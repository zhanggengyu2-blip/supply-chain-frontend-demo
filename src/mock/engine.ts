import { makeSeed, STORAGE_KEY } from './seed.ts'
import { initializeOms, handleOms, beforeOmsShipment, afterOmsShipment } from './oms.ts'
import { upgradePresentation, periodCode } from './presentation.ts'
import { initializeChannels, handleChannel } from './channels.ts'
import {handlePlatform} from './open-platform.ts'
import {handleAuthorization} from './shop-auth.ts'
import {handleFulfillment} from './fulfillment.ts'
import {inventoryBuckets, moveGenericBins} from './fulfillment-stock.ts'
import { applyProduct, applyWarehouse, handleLocation, MASTER_DATA_VERSION, migrateMasterData, refreshMasterReferences,
  assertPhysicalSku, isVirtualSalesSku, skuById, skuReferenced, skuSnapshot, updateWarehouseProduct, warehouseProducts, warehouseReferenced } from './master-data.ts'
import { BOM, BUNDLE, compositionReads, handleComposition, productRelations } from './composition.ts'
import { initializeComposition } from './composition-seed.ts'
import { migrateSkuMappings } from './sku-mapping.ts'
import type { Database, Row } from './seed.ts'

import { initializeReplenishment, initializeStockAlertHistory, saveSettings, requestAction, planLine, receiveBatches, defaultBatch, openLineQuantity } from './replenishment-data.ts'
import { generateForecast } from './procurement-forecast.ts'
import { handleOrganization, initializeOrganization } from './organization.ts'

const copy=<T>(x:T):T=>JSON.parse(JSON.stringify(x))
let memory:Database|undefined
function database():Database {
  if(memory) return memory
  if(typeof localStorage!=='undefined') {
    try {
      const saved=JSON.parse(localStorage.getItem(STORAGE_KEY)||'null')
      if([1,2,MASTER_DATA_VERSION].includes(saved?.version)&&saved.tables&&Number.isFinite(saved.sequence)) {
        const previousVersion=saved.version
        const hadChannels=!!saved.tables['oms/shop']&&!!saved.tables['platform/app']
        const upgraded=migrateMasterData(initializeChannels(initializeOms(previousVersion===1?upgradePresentation(saved):saved)))
        migrateSkuMappings(upgraded)
        const installedComposition=initializeComposition(upgraded)
        const installedPlanning=initializeReplenishment(upgraded)
        const installedStockAlertHistory=initializeStockAlertHistory(upgraded)
        const installedOrganization=initializeOrganization(upgraded)
        refreshMasterReferences(upgraded)
        memory=upgraded // 即使存储配额不足，仍保留读到的业务记录。
        if(previousVersion!==MASTER_DATA_VERSION||!hadChannels||installedComposition||installedPlanning||installedStockAlertHistory||installedOrganization) localStorage.setItem(STORAGE_KEY,JSON.stringify(upgraded))
        return memory!
      }
    } catch {if(memory)return memory} // 无效数据恢复初始状态。
  }
  return memory=freshDatabase()
}
function freshDatabase() {
  const db=migrateMasterData(makeSeed())
  initializeComposition(db)
  initializeReplenishment(db)
  initializeStockAlertHistory(db)
  initializeOrganization(db)
  refreshMasterReferences(db)
  return db
}
function commit(next:Database) {
  refreshMasterReferences(next)
  if(typeof localStorage!=='undefined') localStorage.setItem(STORAGE_KEY,JSON.stringify(next))
  memory=next
}
export function resetDatabase(){commit(freshDatabase())}
export function snapshot(){return copy(database())}
const table=(db:Database,key:string)=>db.tables[key]||[]
function requireRow(db:Database,key:string,id:unknown):Row {
  const matching=table(db,key).filter(r=>r.id===Number(id))
  if(matching.length!==1)throw new Error('数据不存在或 ID 冲突，请核对业务记录。')
  return matching[0]
}
function raw(db:Database,key:string):Row[] {
  if(key==='wms/warehouse')return table(db,'erp/warehouse')
  if(key==='wms/item-category')return table(db,'erp/product-category')
  if(key==='wms/merchant')return [...table(db,'erp/supplier').map(x=>({...x,type:2,code:`SUP-${x.id}`})),...table(db,'erp/customer').map(x=>({...x,type:1,code:`CUS-${x.id}`}))]
  if(key==='wms/item')return warehouseProducts(db)
  if(key==='wms/item-sku')return warehouseProducts(db).flatMap(item=>(item.skus||[]).map((s:Row)=>({...s,itemId:item.id,itemName:item.name,itemCode:item.code,categoryId:item.categoryId,brandId:item.brandId,unit:item.unit})))
  if(key==='erp/stock'||key==='wms/inventory') {
    const categoriesByProduct = new Map(table(db,'erp/product').map(p=>[p.id,p.categoryId]))
    return table(db,'wms/inventory').map(x=>({
      ...x,
      ...inventoryBuckets(db,x.warehouseId,x.skuId),
      productId:x.skuId,
      count:x.quantity,
      ...(key==='erp/stock' ? {categoryId:categoriesByProduct.get(x.skuId)} : {})
    }))
  }
  if(key==='erp/stock-record')return table(db,'wms/inventory-history').map(x=>({...x,productId:x.skuId,count:x.quantity,totalCount:x.afterQuantity,bizId:x.orderId,bizNo:x.orderNo,bizType:x.orderType===1?60:x.orderType===2?70:x.orderType===3?(x.quantity>0?30:32):(x.quantity>0?40:42)}))
  return table(db,key)
}
function enrich(db:Database,row:Row):Row {
  const r=copy(row), p=table(db,'erp/product').find(x=>x.id===(r.productId??r.skuId??r.itemId)), w=table(db,'erp/warehouse').find(x=>x.id===r.warehouseId)
  if(p || r.skuSnapshot) {
    const info = r.skuSnapshot ?? skuSnapshot(db, p?.id)
    if(p && r.itemCode==null)r.itemCode=table(db,'wms/item').find(x=>x.id===p.id)?.code||`ITEM-${p.id}`
    Object.assign(r, { productName:info.name, productBarCode:info.barCode, productUnitName:info.unit,
      unitName:info.unit, itemName:info.name, skuCode:info.code, skuName:info.standard, unit:info.unit })
  }
  if(w)r.warehouseName=w.name
  if(r.categoryId)r.categoryName=table(db,'erp/product-category').find(x=>x.id===r.categoryId)?.name
  if(r.unitId)r.unitName=table(db,'erp/product-unit').find(x=>x.id===r.unitId)?.name
  if(r.brandId)r.brandName=table(db,'wms/item-brand').find(x=>x.id===r.brandId)?.name
  if(r.supplierId)r.supplierName=table(db,'erp/supplier').find(x=>x.id===r.supplierId)?.name
  if(r.customerId)r.customerName=table(db,'erp/customer').find(x=>x.id===r.customerId)?.name
  if(r.merchantId)r.merchantName=raw(db,'wms/merchant').find(x=>x.id===r.merchantId)?.name
  for(const side of ['source','target'])if(r[side+'WarehouseId'])r[side+'WarehouseName']=table(db,'erp/warehouse').find(x=>x.id===r[side+'WarehouseId'])?.name
  if(r.items) r.items=r.items.map((x:Row)=>enrich(db,x))
  if(r.details) r.details=r.details.map((x:Row)=>enrich(db,x))
  if(r.skus)r.skus=r.skus.map((s:Row)=>({...s,itemName:r.name,itemCode:r.code,itemId:r.id}))
  return r
}
export function matches(row:Row,params:Row):boolean {
  for(const [key,value]of Object.entries(params)) {
    if(value===undefined||value===null||value===''||['pageNo','pageSize','type','filterZero','filterZeroQuantity','onlyPositiveQuantity','days','goodsLimit','warehouseLimit'].includes(key))continue
    if(key==='types'){if(!value.map(Number).includes(Number(row.type)))return false;continue}
    if(key==='productId'&&row.items){if(!row.items.some((x:Row)=>x.productId===Number(value)))return false;continue}
    if(['inStatus','outStatus','returnStatus'].includes(key)){
      const quantity=Number(row[key.replace('Status','Count')]||0),total=Number(row.totalCount||0),state=quantity===0?0:quantity>=total?2:1
      if(state!==Number(value))return false;continue
    }
    if(Array.isArray(value)) {
      if(value.length===2&&/Time$/.test(key)){const t=new Date(row[key]).getTime(); if(t<new Date(value[0]).getTime()||t>new Date(value[1]).getTime())return false}
      else if(value.length&&!value.map(String).includes(String(row[key])))return false
    }else if(/Id$/.test(key)||['id','status','creator','updater'].includes(key)){if(String(row[key])!==String(value))return false}
    else if(key.endsWith('Min')){if(Number(row[key.slice(0,-3)])<Number(value))return false}
    else if(key.endsWith('Max')){if(Number(row[key.slice(0,-3)])>Number(value))return false}
    else if(key.endsWith('Enable'))continue
    else if(row[key]===undefined||!String(row[key]).toLowerCase().includes(String(value).toLowerCase()))return false
  }
  return true
}
function filtered(db:Database,key:string,params:Row):Row[]{
  return raw(db,key).map(r=>enrich(db,r)).filter(r=>matches(r,params)).filter(r=>{
    if(key==='wms/merchant'&&params.type!==undefined&&r.type!==Number(params.type))return false
    if(/wms\/(receipt|shipment)-order$/.test(key)&&params.type!==undefined&&r.type!==Number(params.type))return false
    if(key==='erp/purchase-order'&&params.inEnable&&(r.status!==20||!r.items.some((l:Row)=>openLineQuantity(l)>0)))return false
    if((params.filterZero||params.filterZeroQuantity)&&r.quantity===0)return false
    if(key==='wms/inventory'&&String(params.onlyPositiveQuantity)==='true'&&!(Number(r.quantity)>0))return false
    return true
  })
}
function paginate(list:Row[],params:Row){const page=Math.max(1,Number(params.pageNo)||1),size=Math.max(1,Number(params.pageSize)||10);return {list:list.slice((page-1)*size,page*size),total:list.length}}
function stockMoves(db:Database,moves:Row[],order:Row,type:number,sourceDocumentType:string){
  const projected=new Map<string,number>()
  for(const move of moves){
    requireRow(db,'erp/warehouse',move.warehouseId)
    skuById(db,move.skuId)
    assertPhysicalSku(db,move.skuId)
    if(!Number.isFinite(move.quantity))throw new Error('数量必须是有效数字。')
    const key=`${move.warehouseId}:${move.skuId}`,stock=table(db,'wms/inventory').find(x=>x.warehouseId===move.warehouseId&&x.skuId===move.skuId)
    const after=(projected.get(key)??stock?.quantity??0)+move.quantity
    const buckets=inventoryBuckets(db,move.warehouseId,move.skuId,order.omsOrderId)
    if(move.quantity<0&&after>=0&&after<buckets.reserved+buckets.picked+buckets.isolated+buckets.restricted)throw new Error('库存已被其他订单占用，不能执行本次出库或调整。')
    if(after<0)throw new Error('库存不足，操作未执行；可先入库或调整出库数量。')
    projected.set(key,after)
  }
  for(const move of moves){
    let stock=table(db,'wms/inventory').find(x=>x.warehouseId===move.warehouseId&&x.skuId===move.skuId)
    if(!stock){stock={id:db.sequence++,warehouseId:move.warehouseId,skuId:move.skuId,itemId:move.skuId,quantity:0};db.tables['wms/inventory'].push(stock)}
    if(!(type===2&&order.work))moveGenericBins(db,move.warehouseId,move.skuId,move.quantity)
    const before=stock.quantity;stock.quantity+=move.quantity
    db.tables['wms/inventory-history'].unshift({...move,id:db.sequence++,beforeQuantity:before,afterQuantity:stock.quantity,orderId:order.id,orderNo:order.no,orderType:type,sourceDocumentType,price:move.price||0,totalPrice:Number(((move.price||0)*move.quantity).toFixed(2)),createTime:Date.now(),remark:'仓储作业完成'})
  }
}
function complete(db:Database,key:string,order:Row){
  if(order.status!==0)throw new Error('只有草稿单据可以执行，已完成单据不会重复变更库存。')
  if(key==='wms/shipment-order')beforeOmsShipment(db,order)
  if(!order.details?.length)throw new Error('请先添加至少一条商品明细。')
  const kind=key.split('/')[1],type=kind==='receipt-order'?1:kind==='shipment-order'?2:kind==='movement-order'?3:4
  const moves:Row[]=[]
  for(const d of order.details){
    const quantity=Number(d.quantity),skuId=Number(d.skuId),warehouseId=Number(order.warehouseId??d.warehouseId)
    if(type!==4&&(!Number.isFinite(quantity)||quantity<=0))throw new Error('单据数量必须大于零。')
    if(type===3){if(d.sourceWarehouseId===d.targetWarehouseId)throw new Error('移出仓库与移入仓库不能相同。');moves.push({skuId,warehouseId:Number(d.sourceWarehouseId),quantity:-quantity,price:d.price},{skuId,warehouseId:Number(d.targetWarehouseId),quantity,price:d.price})}
    else if(type===4){
      const current=table(db,'wms/inventory').find(x=>x.warehouseId===warehouseId&&x.skuId===skuId)?.quantity||0
      if(!Number.isFinite(Number(d.checkQuantity))||Number(d.checkQuantity)<0)throw new Error('实盘数量必须是非负数。')
      if(current!==Number(d.quantity))throw new Error('库存已发生变化，请重新编辑盘点单后再执行。')
      moves.push({skuId,warehouseId,quantity:Number(d.checkQuantity)-current,price:d.price})
    }else moves.push({skuId,warehouseId,quantity:type===2?-quantity:quantity,price:d.price})
  }
  // 只有显式关联到 PO/SO 的单据才回写 ERP，不把任意文本单号当成真实集成。
  const erpKey=type===1?'erp/purchase-order':type===2?'erp/sale-order':''
  const reference=erpKey ? linkedErpOrder(db, key, order) : undefined
  if(reference){
    if(type===2&&order.omsOrderId&&reference.omsOrderId!==order.omsOrderId)throw new Error('出库单与 OMS、ERP 销售订单的关联不一致。')
    if(type===2&&reference.omsOrderId&&order.omsOrderId!==reference.omsOrderId)throw new Error('关联销售单已交由OMS履约，请使用OMS下发的出库任务。')
    if(reference.status!==20)throw new Error('关联 ERP 订单尚未审批，不能执行仓储单据。')
    if((type===1&&order.merchantId!==reference.supplierId)||(type===2&&order.merchantId!==reference.customerId))throw new Error('往来企业与关联 ERP 订单不一致。')
    const column=type===1?'inCount':'outCount'
    for(const detail of order.details){
      const matches=reference.items.filter((x:Row)=>x.productId===detail.skuId
        && (detail.erpOrderItemId==null||x.id===detail.erpOrderItemId))
      if(matches.length!==1)throw new Error('仓储明细无法唯一关联 ERP 订单行，请核对 SKU 和订单行。')
      const line=matches[0],qty=Number(detail.quantity)
      if(Number(line[column]||0)+qty>line.count)throw new Error('执行数量超过关联 ERP 订单的剩余数量。')
      if(type===1){detail.erpOrderItemId=line.id;receiveBatches(line,order.warehouseId,qty,order,detail)}
      line[column]=(line[column]||0)+qty
    }
    reference[column]=reference.items.reduce((s:number,x:Row)=>s+(x[column]||0),0)
  }else if(order.bizOrderNo&&/^(PO|SO)-\d{6}-/.test(order.bizOrderNo))throw new Error('关联 ERP 订单不存在，请核对业务单号。')
  if(order.erpPurchaseInId){
    const intake=requireRow(db,'erp/purchase-in',order.erpPurchaseInId)
    if(intake.orderId!==reference?.id||intake.supplierId!==order.merchantId||intake.items.length!==order.details.length
      || intake.items.some((item:Row)=>!order.details.some((detail:Row)=>detail.skuId===item.productId&&Number(detail.quantity)===Number(item.count)&&order.warehouseId===item.warehouseId))){
      throw new Error('关联收货明细与 ERP 入库单不一致，请从 ERP 更新关联入库单。')
    }
  }
  stockMoves(db,moves,order,type,key)
  order.status=4;order.updateTime=Date.now()
  if(type===1 && reference && !order.erpPurchaseInId){
    const id=db.sequence++
    const items=order.details.map((d:Row)=>{
      const poLine=reference.items.find((l:Row)=>l.id===d.erpOrderItemId)
      return {id:db.sequence++,orderItemId:poLine.id,productId:d.skuId,warehouseId:order.warehouseId,skuSnapshot:poLine.skuSnapshot,
        productUnitId:poLine.productUnitId,count:d.quantity,arrived:d.arrived??d.quantity,productPrice:d.price,totalPrice:d.quantity*(d.price||0)}
    })
    const totalPrice=items.reduce((s:number,l:Row)=>s+l.totalPrice,0)
    table(db,'erp/purchase-in').unshift({id,no:'PI-'+periodCode()+'-'+id,orderId:reference.id,orderNo:reference.no,supplierId:reference.supplierId,
      accountId:reference.accountId,items,totalCount:items.reduce((s:number,l:Row)=>s+l.count,0),totalPrice,totalProductPrice:totalPrice,
      inTime:order.orderTime??order.updateTime,createTime:order.updateTime,creatorName:'仓储作业岗',remark:'仓储收货回写'})
    order.erpPurchaseInId=id
  }
  if(key==='wms/shipment-order')afterOmsShipment(db,order)
  if(order.erpPurchaseInId){const erpIn=requireRow(db,'erp/purchase-in',order.erpPurchaseInId);erpIn.status=20;erpIn.actualAt=order.updateTime;erpIn.wmsOrderId=order.id}
  if(type===4){order.totalQuantity=moves.reduce((s,x)=>s+x.quantity,0);order.actualPrice=order.details.reduce((s:number,x:Row)=>s+Number(x.checkQuantity)*Number(x.price||0),0)}
}
function linkedErpOrder(db:Database,key:string,order:Row) {
  const receipt=key==='wms/receipt-order'
  const name=receipt?'erp/purchase-order':'erp/sale-order'
  const field=receipt?'erpPurchaseOrderId':'erpOrderId'
  if(order[field]!=null) return requireRow(db,name,order[field])
  if(!order.bizOrderNo) return
  const matches=table(db,name).filter(x=>x.no===order.bizOrderNo)
  if(matches.length>1) throw new Error('ERP 业务单号对应多张单据，请人工核查。')
  if(matches.length===1) {
    order[field]=matches[0].id
    return matches[0]
  }
}

function validateDocument(db:Database,key:string,row:Row,existing?:Row){
  if(key==='erp/purchase-order')requireRow(db,'erp/supplier',row.supplierId)
  if(key==='erp/sale-order')requireRow(db,'erp/customer',row.customerId)
  if(/erp\/(purchase-order|sale-order|purchase-in)$/.test(key)){
    if(!row.items?.length)throw new Error('订单至少需要一个产品。')
    for(const line of row.items){
      const previous=existing?.items?.find((x:Row)=>x.id===line.id&&x.productId===Number(line.productId))
      const sku=skuById(db,line.productId,!previous&&key!=='erp/purchase-in')
      assertPhysicalSku(db,sku.id)
      line.productId=sku.id
      line.productUnitId=previous?.productUnitId ?? sku.unitId
      line.skuSnapshot=previous?.skuSnapshot??skuSnapshot(db,sku.id)
      if(!Number.isFinite(Number(line.count))||Number(line.count)<=0)throw new Error('订单数量必须大于零。')
      if(key==='erp/purchase-in')requireRow(db,'erp/warehouse',line.warehouseId)
    }
  }
  if(key.startsWith('wms/')&&key.endsWith('-order')){
    if(!row.details?.length)throw new Error('请添加至少一条商品明细。')
    if(!key.includes('movement'))row.warehouseId=requireRow(db,'erp/warehouse',row.warehouseId).id
    for(const line of row.details) {
      const sku=skuById(db,line.skuId)
      if(line.itemId!=null&&Number(line.itemId)!==sku.id)throw new Error('商品与内部 SKU 不一致。')
      assertPhysicalSku(db,sku.id)
      line.skuId=line.itemId=sku.id
      const previous=existing?.details?.find((x:Row)=>x.id===line.id&&x.skuId===sku.id)
      line.skuSnapshot=previous?.skuSnapshot??skuSnapshot(db,sku.id)
      if(key==='wms/movement-order'){
        line.sourceWarehouseId=requireRow(db,'erp/warehouse',line.sourceWarehouseId).id
        line.targetWarehouseId=requireRow(db,'erp/warehouse',line.targetWarehouseId).id
      }else{
        if(line.warehouseId!=null&&Number(line.warehouseId)!==row.warehouseId)throw new Error('明细仓库与单据仓库不一致。')
        line.warehouseId=row.warehouseId
      }
    }
    if(['wms/receipt-order','wms/shipment-order'].includes(key)){
      const field=key==='wms/receipt-order'?'erpPurchaseOrderId':'erpOrderId'
      // 人工仓储表单按 ERP 单号选择；已保存的关系在执行时按 ID 读取。
      if(existing&&row.bizOrderNo!==existing.bizOrderNo)delete row[field]
      const reference=linkedErpOrder(db,key,row)
      if(reference&&row.bizOrderNo&&row.bizOrderNo!==reference.no)throw new Error('ERP 单号与关联 ID 不一致。')
    }
  }
}
function stats(db:Database,key:string,action:string,params:Row):any{
  if(key.startsWith('erp/')){
    const orders=table(db,key.includes('purchase')?'erp/purchase-order':'erp/sale-order').filter(x=>x.status===20)
    const now=new Date(),today=new Date(now.getFullYear(),now.getMonth(),now.getDate()).getTime(),yesterday=today-86400000
    const sum=(fn:(d:Date)=>boolean)=>orders.filter(x=>fn(new Date(x.orderTime))).reduce((s,x)=>s+x.totalPrice,0)
    if(action==='summary')return {todayPrice:sum(d=>d.getTime()>=today),yesterdayPrice:sum(d=>d.getTime()>=yesterday&&d.getTime()<today),monthPrice:sum(d=>d.getFullYear()===now.getFullYear()&&d.getMonth()===now.getMonth()),yearPrice:sum(d=>d.getFullYear()===now.getFullYear())}
    return Array.from({length:14},(_,i)=>{const start=today-(13-i)*86400000;return {time:new Date(start).toLocaleDateString('sv-SE'),price:sum(d=>d.getTime()>=start&&d.getTime()<start+86400000)}})
  }
  const keys=['receipt','shipment','movement','check'].map(x=>`wms/${x}-order`),selected=(key:string)=>filtered(db,key,params)
  if(action==='order-summary')return keys.map((key,i)=>{const rows=selected(key);return {type:i+1,total:rows.length,statuses:[0,4,5].map(status=>({status,count:rows.filter(r=>r.status===status).length}))}})
  if(action==='order-trend')return Array.from({length:Number(params.days)||7},(_,i)=>{const d=new Date();d.setDate(d.getDate()-((Number(params.days)||7)-1-i));const day=d.toLocaleDateString('sv-SE');return {time:day,...Object.fromEntries(keys.map((key,n)=>[['receiptCount','shipmentCount','movementCount','checkCount'][n],selected(key).filter(r=>new Date(r.orderTime).toLocaleDateString('sv-SE')===day).length]))}})
  const inventory=filtered(db,'wms/inventory',params),sum=(items:Row[])=>items.reduce((s,x)=>s+x.quantity,0)
  return {totalQuantity:sum(inventory),goodsShareList:warehouseProducts(db).map(p=>({id:p.id,name:p.name,quantity:sum(inventory.filter(x=>x.itemId===p.id))})).sort((a,b)=>b.quantity-a.quantity).slice(0,Number(params.goodsLimit)||10),warehouseDistributionList:table(db,'erp/warehouse').map(w=>({id:w.id,name:w.name,quantity:sum(inventory.filter(x=>x.warehouseId===w.id))}))}
}
export async function dispatch(option:{url:string;method?:string;params?:Row;data?:Row}):Promise<any>{
  const parsed=new URL(option.url,'http://demo.invalid'),params:Row={...Object.fromEntries(parsed.searchParams),...option.params},parts=parsed.pathname.replace(/^\//,'').split('/'),action=parts.pop()!,key=parts.join('/'),db=database()
  if(key.startsWith('organization/')){
    const next=copy(db),result=handleOrganization(next,key,action,copy(option.data||{}))
    commit(next);return result
  }
  if(key==='plan'){
    const next=copy(db), data=copy(option.data||{})
    let result:any=true
    if(['defaults','vendor','relation','policy'].includes(action))saveSettings(next,action,data)
    else if(['request','submit','oa'].includes(action))result=requestAction(next,action,data)
    else if(action==='schedule')planLine(next,data)
    else if(action==='forecast')result=generateForecast(next,data)
    else throw Error('不支持此采购操作。')
    commit(next);return result
  }
  if(key==='erp/product-relations'&&action==='get')return copy(productRelations(db,Number(params.id)))
  if(key===BOM||key===BUNDLE){
    const readOnly=compositionReads.has(action),next=readOnly?db:copy(db)
    const result=handleComposition(next,key,action,params,copy(option.data||{}))
    if(!readOnly)commit(next)
    return copy(result)
  }
  if(key.startsWith('platform/')){const next=copy(db);const result=handlePlatform(next,key,action,params,copy(option.data||{}));commit(next);return copy(result)}
  if(key==='oms/authorization'){const next=copy(db);const result=handleAuthorization(next,action,params,copy(option.data||{}));commit(next);return copy(result)}
  if(key==='oms/channel'){const next=copy(db);const result=handleChannel(next,action,params,copy(option.data||{}));commit(next);return copy(result)}
  if(key==='oms/fulfillment'){const next=copy(db);const result=handleFulfillment(next,action,params,copy(option.data||{}),handleOms);commit(next);return copy(result)}
  if(key.startsWith('oms/')){const next=copy(db);const result=handleOms(next,action,params,copy(option.data||{}));if(action!=='check-stock')commit(next);return copy(result)}
  if(key==='wms/location'){
    const next=copy(db),result=handleLocation(next,action,params,copy(option.data||{}))
    if(action!=='list')commit(next)
    return copy(result)
  }
  if(key.includes('statistics'))return copy(stats(db,key,action,params))
  if(action==='list-by-order-id'){const order=requireRow(db,key.replace('-detail',''),params.orderId);return copy((order.details||[]).map((x:Row)=>enrich(db,{...x,warehouseId:x.warehouseId??order.warehouseId})))}
  if(action==='get-count')return raw(db,'erp/stock').filter(r=>Number(r.productId)===Number(params.productId)&&(params.warehouseId===undefined||r.warehouseId===Number(params.warehouseId))).reduce((s,r)=>s+r.count,0)
  if(action==='page')return copy(paginate(filtered(db,key,params),params))
  if(action==='simple-list'||action==='list'){
    const list=filtered(db,key,params)
    return copy(action==='simple-list'&&key==='erp/product'?list.filter(x=>x.status===0&&!x.masterDataIssue&&!isVirtualSalesSku(db,x.id)):list)
  }
  if(action==='get'){
    if(key==='erp/stock'&&params.id===undefined)return copy(raw(db,key).find(r=>r.warehouseId===Number(params.warehouseId)&&r.productId===Number(params.productId))||{count:0})
    const row=raw(db,key).find(x=>x.id===Number(params.id));if(!row)throw new Error('数据不存在。');return key==='erp/product'?{...enrich(db,row),skuReferenced:skuReferenced(db,row.id)}:enrich(db,row)
  }
  if(action==='export-excel'){
    const rows=filtered(db,key,params),columns=Object.keys(rows[0]||{}).filter(k=>typeof rows[0][k]!=='object')
    const quote=(v:unknown)=>{let text=String(v??'');if(/^[=+\-@]/.test(text))text="'"+text;return '"'+text.replaceAll('"','""')+'"'}
    return new Blob(['\ufeff'+[columns.map(quote).join(','),...rows.map(r=>columns.map(c=>quote(r[c])).join(','))].join('\r\n')],{type:'text/csv;charset=utf-8'})
  }
  const next=copy(db),data=copy(option.data||{}),id=Number(params.id??data.id)
  const writable=key==='wms/warehouse'?'erp/warehouse':key
  if(['erp/warehouse','wms/item-category','wms/item-sku'].includes(key))throw new Error('当前工作台仅可查询该资料，请在所属工作台维护。')
  if(key==='wms/item'){
    if(action!=='update')throw new Error('请在 ERP 创建、停用或删除基础商品。')
    updateWarehouseProduct(next,id,data);commit(next);return id
  }
  if(['erp/stock','erp/stock-record','wms/inventory','wms/inventory-history','wms/bin-stock','wms/isolation','wms/stock-state-log'].includes(key)){
    throw new Error('库存和流水必须通过仓储业务单据变更。')
  }
  if(!['erp/product','erp/product-category','erp/product-unit','erp/customer','erp/supplier','erp/warehouse',
    'erp/sale-order','erp/purchase-order','erp/purchase-in','wms/item-brand','wms/receipt-order','wms/shipment-order',
    'wms/movement-order','wms/check-order','wms/merchant'].includes(writable))throw new Error('该操作暂未开放，数据未发生变更。')
  if(key==='wms/merchant')return mutateMerchant(next,action,params,data)
  if(!next.tables[writable])throw new Error('该操作暂未开放，数据未发生变更。')
  const rows=next.tables[writable]
  if(writable==='wms/shipment-order'&&['update','delete','cancel'].includes(action)){const target=requireRow(next,writable,id||params.ids);if(target.omsOrderId)throw new Error('OMS关联任务请通过作业处理、订单取消或异常处理操作，避免破坏订单关系。')}
  if(writable==='erp/sale-order'&&['update','delete','update-status'].includes(action)){const protectedOrder=rows.some(x=>(x.id===id||String(params.ids||'').split(',').includes(String(x.id)))&&(x.omsOrderId||x.omsCancelled));if(protectedOrder)throw new Error('OMS关联订单请在OMS工作台操作。')}
  if(action==='create'||action==='update'){
    const existing=action==='update'?requireRow(next,writable,id):undefined
    if(existing&&((writable.startsWith('wms/')&&writable.endsWith('-order')&&existing.status!==0)||(/erp\/(purchase-order|sale-order|purchase-in)/.test(writable)&&existing.status!==10)))throw new Error('当前单据状态不允许编辑。')
    const row:Row={...(existing||{}),...data,id:existing?.id??next.sequence++,createTime:existing?.createTime||Date.now(),updateTime:Date.now(),creator:'1',creatorName:'供应链管理员',updater:'1',updaterName:'供应链管理员'}
    if(row.no===undefined&&(writable.includes('order')||writable==='erp/purchase-in'))row.no=`${writable==='erp/purchase-in'?'PI':writable.includes('purchase')?'PO':'SO'}-${periodCode()}-${row.id}`
    if(writable.includes('order')||writable==='erp/purchase-in')row.status=existing?.status??(writable.startsWith('wms/')?0:10)
    if(rows.some(x=>x.id!==row.id&&((row.code&&row.code===x.code)||(row.no&&row.no===x.no))))throw new Error('编号已存在，请使用其他编号。')
    validateDocument(next,writable,row,existing)
    if(row.items)row.items=row.items.map((x:Row)=>{
      const old=existing?.items?.find((line:Row)=>line.id===x.id&&line.productId===x.productId)
      if(writable==='erp/purchase-order'){
        x.batches=old?.batches||[]
        if(old && x.batches.length && (old.count!==x.count||row.supplierId!==existing?.supplierId)){
          const [batch]=x.batches
          if(x.batches.length!==1||batch.history.length||batch.received||batch.closed)throw Error('请先在交货计划调整已排批次。')
          const updated=defaultBatch(next,row,x,batch.warehouseId,x.count)
          x.batches=[{...updated,id:batch.id,initial:batch.initial}]
        }
        if(!old && x.warehouseId){requireRow(next,'erp/warehouse',x.warehouseId);x.batches=[defaultBatch(next,row,x,x.warehouseId,x.count)]}
      }
      return {...x,id:old?.id??next.sequence++,inCount:old?.inCount||0,outCount:old?.outCount||0}
    })
    if(row.details)row.details=row.details.map((x:Row)=>({...x,id:existing?.details?.find((line:Row)=>line.id===x.id&&line.skuId===x.skuId)?.id??next.sequence++}))
    if(writable==='erp/purchase-in'){
      const reference=requireRow(next,'erp/purchase-order',row.orderId)
      row.orderId=reference.id
      row.orderNo=reference.no
      for(const item of row.items){
        const match=reference.items.filter((x:Row)=>x.productId===item.productId
          && (item.orderItemId==null||x.id===Number(item.orderItemId)))
        if(match.length!==1)throw new Error('入库明细与采购订单行不一致，请重新选择采购订单。')
        item.arrived=Number(item.arrived??item.count)
        if(!Number.isFinite(item.arrived)||item.arrived<item.count)throw Error('合格数量不得超过实际到货数量。')
        item.orderItemId=match[0].id
        item.skuSnapshot=match[0].skuSnapshot??item.skuSnapshot
        item.warehouseId=Number(item.warehouseId)
      }
      if(new Set(row.items.map((x:Row)=>x.warehouseId)).size!==1)throw new Error('每张采购入库单仅支持一个仓库，请分单操作。')
      const wm=next.tables['wms/receipt-order'].find(x=>x.erpPurchaseInId===row.id)
      const fields={warehouseId:Number(row.items[0].warehouseId),bizOrderNo:reference.no,erpPurchaseOrderId:reference.id,merchantId:row.supplierId,type:101,orderTime:row.inTime,totalQuantity:row.totalCount,totalPrice:row.totalPrice,details:row.items.map((x:Row)=>({id:next.sequence++,skuId:x.productId,itemId:x.productId,erpOrderItemId:x.orderItemId,batchId:x.batchId,arrived:x.arrived,skuSnapshot:x.skuSnapshot,quantity:x.count,price:x.productPrice,totalPrice:x.totalPrice})),erpPurchaseInId:row.id,status:0}
      if(wm)Object.assign(wm,fields)
      else next.tables['wms/receipt-order'].unshift({id:next.sequence++,no:`RK-${periodCode()}-${row.id}`,...fields})
    }
    let saved=row
    if(writable==='erp/product')saved=applyProduct(next,row,existing)
    if(writable==='erp/warehouse'){
      if(['status','warehousePrice','truckagePrice','principal'].some(field=>Object.hasOwn(data,field)))throw new Error('请仅修改仓储资料表单中的字段。')
      saved={...existing,id:row.id,createTime:row.createTime,updateTime:row.updateTime,...applyWarehouse(next,row)}
      if(!existing)saved.status=0
    }
    if(action==='create')rows.unshift(saved);else rows.splice(rows.findIndex(x=>x.id===id),1,saved)
    commit(next);return row.id
  }
  if(action==='delete'){
    const ids=String(params.ids??params.id??'').split(',').map(Number)
    if(!ids.length)throw new Error('请选择需要删除的数据。')
    for(const candidate of ids){const row=requireRow(next,writable,candidate)
      if((writable.startsWith('wms/')&&writable.endsWith('-order')&&row.status===4)||(/erp\/(purchase-order|sale-order|purchase-in)/.test(writable)&&row.status===20))throw new Error('已完成或已审批单据不能删除。')
      if(writable==='erp/product'){
        if(skuReferenced(next,candidate))throw new Error('商品已有库存或业务引用，不能删除，可停用。')
        next.tables['wms/item']=table(next,'wms/item').filter(x=>x.id!==candidate)
      }
      if(writable==='erp/warehouse'&&warehouseReferenced(next,candidate))throw new Error('仓库已有货位、库存或业务引用，不能删除。')
      if(writable==='erp/purchase-order'&&(table(next,'erp/purchase-in').some(x=>x.orderId===candidate)||table(next,'wms/receipt-order').some(x=>x.erpPurchaseOrderId===candidate||x.bizOrderNo===row.no)))throw new Error('采购订单已关联入库或收货，不能删除。')
      if(writable==='erp/sale-order'&&table(next,'wms/shipment-order').some(x=>x.erpOrderId===candidate||x.bizOrderNo===row.no))throw new Error('销售订单已关联出库单，不能删除。')
      if(writable==='erp/supplier'&&['plan/vendor','plan/relation','plan/policy'].some(k=>table(next,k).some(r=>r.supplierId===candidate)))throw Error('供应商已配置补货或供货关系。')
      if(['erp/supplier','erp/customer'].includes(writable)&&[...table(next,'erp/purchase-order'),...table(next,'erp/sale-order')].some(x=>x.supplierId===candidate||x.customerId===candidate))throw new Error('该往来企业已有单据关联，不能删除。')
      if(writable==='erp/product-category'&&[...table(next,'erp/product'),...table(next,'wms/item'),...table(next,'erp/product-category')].some(x=>x.categoryId===candidate||x.parentId===candidate))throw new Error('该分类已被产品或子分类使用，不能删除。')
      if(writable==='erp/product-unit'&&table(next,'erp/product').some(x=>x.unitId===candidate))throw new Error('该单位已被产品使用，不能删除。')
      if(writable==='wms/item-brand'&&table(next,'wms/item').some(x=>x.brandId===candidate))throw new Error('该品牌已被商品使用，不能删除。')
      if(writable==='erp/purchase-in')next.tables['wms/receipt-order']=next.tables['wms/receipt-order'].filter(x=>x.erpPurchaseInId!==candidate)
      if(writable==='wms/receipt-order'&&row.erpPurchaseInId)throw new Error('关联 ERP 采购入库单请从 ERP 采购入库页面删除。')
      rows.splice(rows.findIndex(x=>x.id===candidate),1)
    }commit(next);return true
  }
  if(!['complete','cancel','update-status','update-default-status'].includes(action))throw new Error('该操作暂未开放，数据未发生变更。')
  const row=requireRow(next,writable,id)
  if(action==='complete'&&['wms/receipt-order','wms/shipment-order','wms/movement-order','wms/check-order'].includes(key))complete(next,key,row)
  else if(action==='cancel'&&key.startsWith('wms/')&&key.endsWith('-order')){if(row.status!==0)throw new Error('只有草稿单据可以作废；已执行库存不在此处回滚。');row.status=5}
  else if(action==='update-status'){
    if(key==='erp/purchase-in'){
      if(Number(params.status)!==20)throw new Error('已执行的采购入库单暂不支持反审批，避免重复回滚关联库存。')
      const wm=next.tables['wms/receipt-order'].find(x=>x.erpPurchaseInId===row.id)
      if(!wm)throw new Error('未找到关联仓储单据。')
      complete(next,'wms/receipt-order',wm);commit(next);return true
    }
    if(!/erp\/(purchase|sale)-order$/.test(key))throw new Error('该单据暂不支持审批。')
    if(![10,20].includes(Number(params.status)))throw new Error('无效的审批状态。')
    if(Number(params.status)===10&&(row.inCount>0||row.outCount>0))throw new Error('已有执行记录的订单不能反审批。')
    row.status=Number(params.status)
  }else if(action==='update-default-status'&&key==='wms/warehouse'){rows.forEach(x=>x.defaultStatus=x.id===id?Boolean(params.defaultStatus??true):false)}
  else throw new Error('该操作暂未开放，数据未发生变更。')
  commit(next);return true
}
function mutateMerchant(next:Database,action:string,params:Row,data:Row):any{
  const type=Number(data.type??2),key=type===1?'erp/customer':'erp/supplier',id=Number(data.id??params.id)
  if(type===3&&['create','update'].includes(action))throw new Error('暂不支持同时设置两种往来企业角色，请选择客户或供应商。')
  if(action==='create'){data.id=next.sequence++;data.status=0;data.createTime=Date.now();next.tables[key].unshift(data);commit(next);return data.id}
  const existingKey=table(next,'erp/customer').some(x=>x.id===id)?'erp/customer':'erp/supplier'
  const row=requireRow(next,existingKey,id)
  if(action==='update'){if(type===3)throw new Error('暂不支持同时设置两种往来企业角色。');Object.assign(row,data)}
  else if(action==='delete'){if(existingKey==='erp/supplier'&&['plan/vendor','plan/relation','plan/policy'].some(k=>table(next,k).some(r=>r.supplierId===id)))throw Error('供应商已配置补货或供货关系。');if([...table(next,'erp/purchase-order'),...table(next,'erp/sale-order')].some(x=>x.supplierId===id||x.customerId===id))throw new Error('该企业已有单据关联，不能删除。');next.tables[existingKey]=next.tables[existingKey].filter(x=>x.id!==id)}
  else throw new Error('该操作暂未开放。')
  commit(next);return true
}
