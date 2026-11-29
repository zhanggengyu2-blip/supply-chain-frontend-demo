import {cancelDetailedFromSource} from './fulfillment.ts'
import type {Database,Row} from './seed.ts'
import {handleOms,recordOrderEvent} from './oms.ts'
import {periodCode} from './presentation.ts'
import {initializePlatformSettings,shopBlockReason,appBlockReason,appFor} from './open-platform.ts'
import {PLATFORMS,commercialFingerprint,sourceFingerprint} from './order-origin.ts'

import { assertPhysicalSku, isVirtualSalesSku, skuSnapshot } from './master-data.ts'
import { mappedSku, presetSkuId, presetSkuCode, seedSkuMapping, saveSkuMapping } from './sku-mapping.ts'

export const CONNECTIONS:Record<string,string>={pending:'待接入',connected:'已接入',unbound:'已解除'}
const table=(db:Database,key:string)=>db.tables[key]||[]
const clone=<T>(value:T):T=>JSON.parse(JSON.stringify(value))
const get=(db:Database,key:string,id:any)=>{const row=table(db,key).find(x=>x.id===Number(id));if(!row)throw new Error('记录不存在，请刷新后重试。');return row}
const defaultRules=()=>({importUnpaid:false,importCancelled:false,autoSyncEnabled:false,intervalMinutes:15})
const sourceKey=(shop:Row,source:Row)=>`platform:${shop.platform}:${shop.code}:${source.no}`

// 独立来源池：不是从OMS订单反向生成。新店铺有自己的来源单和业务编号。
function seedPlatformOrders(db:Database,shop:Row){
 const prefix=({taobao:'TB',jd:'JD',douyin:'DY',pdd:'PDD'} as Row)[shop.platform]
 const places=[['浙江省','杭州市','滨江区','江南路18号'],['广东省','深圳市','南山区','创业路26号'],['江苏省','苏州市','工业园区','星海街36号']]
 for(let i=0;i<5;i++){
  const sku=presetSkuId(shop.platform,i),product=table(db,'erp/product').find(x=>x.id===sku),quantity=i%2+1
  if(!product)continue
  if(i<4)seedSkuMapping(db,shop,sku)
  const address=places[i%3]
  const created=Date.now()-i*3600000
  const shippingHours=({taobao:24,jd:18,douyin:16,pdd:24} as Row)[shop.platform] || 24
  table(db,'oms/platform-order').push({id:db.sequence++,shopId:shop.id,no:`${prefix}-${shop.code}-${String(i+1).padStart(3,'0')}`,platform:shop.platform,customerId:101+i%3,
   recipient:['林安','许宁','周禾'][i%3],phone:'138****0000',address:{province:address[0],city:address[1],district:address[2],detail:address[3]},
   items:[{skuCode:i===4?'CHANNEL-SKU-UNMAPPED':presetSkuCode(sku),quantity,price:product.salePrice}],totalPrice:quantity*product.salePrice,
   paymentStatus:i===2?'unpaid':'paid',orderStatus:i===3?'cancelled':'open',version:1,createTime:created,promiseAt:created+shippingHours*3600000,updateTime:Date.now(),syncStatus:'pending',lastSyncTime:null})
 }
}

export function initializeChannels(db:Database):Database {
 for(const order of table(db,'oms/order')){
  order.sourceType??='manual';order.sourceBusinessNo??=order.no
  order.paymentStatus??='not_applicable';order.reviewStatus??=order.erpOrderId?'approved':'pending'
 }
 if(db.tables['oms/shop'])return initializePlatformSettings(db)
 for(const key of ['oms/shop','oms/platform-order','oms/source-map','oms/sync-log'])db.tables[key]??=[]
 Object.entries(PLATFORMS).forEach(([platform,title],i)=>{
  const shop={id:9101+i,platform,code:`SHOP-${i+1}`,name:`澄禾${title}旗舰店`,connection:'connected',enabled:true,rules:defaultRules(),createTime:Date.now(),authorizedTime:Date.now(),lastSyncTime:null}
  table(db,'oms/shop').push(shop);seedPlatformOrders(db,shop)
 })
 return initializePlatformSettings(db)
}

export function createAuthorizedShop(db:Database,identity:Row,session:Row):Row {
 let shop=table(db,'oms/shop').find(x=>x.platform===identity.platform&&x.code===identity.code)
 if(!shop){shop={id:db.sequence++,platform:identity.platform,code:identity.code,name:identity.name,rules:defaultRules(),createTime:Date.now(),lastSyncTime:null};table(db,'oms/shop').unshift(shop);seedPlatformOrders(db,shop)}
 Object.assign(shop,{connection:'connected',enabled:true,authorizationStatus:'authorized',authorizedTime:session.authorizedTime,authorizationExpiresAt:session.authorizationExpiresAt,appGeneration:session.appGeneration,authorizationSessionId:session.id})
 return shop
}

export function erpIntakeReason(db:Database,erp:Row):string {
 if(erp.omsOrderId||table(db,'oms/order').some(x=>x.erpOrderId===erp.id))return '已关联OMS订单'
 if(erp.omsCancelled)return '来源订单已终止'
 if(erp.status!==20)return 'ERP尚未审核'
 if(Number(erp.outCount||0)>0||(erp.items||[]).some((x:Row)=>Number(x.outCount||0)>0))return '已有出库记录，当前不接入部分履约单'
 if(table(db,'wms/shipment-order').some(x=>x.bizOrderNo===erp.no&&[0,4].includes(x.status)))return '已有仓储出库任务，避免重复履约'
 if(!table(db,'erp/customer').some(x=>x.id===erp.customerId))return '客户资料不存在'
 if(!erp.items?.length||!Number.isFinite(erp.totalPrice)||erp.totalPrice<0)return '订单明细或金额不完整'
 const skuIds=new Set<number>()
 for(const item of erp.items){
  const product=table(db,'erp/product').find(x=>x.id===item.productId)
  if(!product||product.status!==0)return '商品不存在或已停用'
  if(product.masterDataIssue)return product.masterDataIssue
  if(isVirtualSalesSku(db,product.id))return '虚拟组合销售 SKU 暂未开通履约'
  if(skuIds.has(item.productId))return '同SKU存在多行，请在ERP合并后接入'
  skuIds.add(item.productId)
  if(!Number.isSafeInteger(Number(item.count))||Number(item.count)<=0||!Number.isFinite(Number(item.productPrice))||Number(item.productPrice)<0)return '数量或单价无效'
 }
 if(Number(erp.totalCount)!==erp.items.reduce((s:number,x:Row)=>s+Number(x.count),0))return '订单汇总数量与明细不一致'
 return ''
}

function nextOrder(db:Database,fields:Row){
 const id=db.sequence++,order:Row={id,no:`OMS-${periodCode()}-${id}`,status:'pending_review',reviewStatus:'pending',createTime:Date.now(),updateTime:Date.now(),history:[],...fields}
 table(db,'oms/order').unshift(order);return order
}
function resolveItems(db:Database,source:Row){
 if(!source.items?.length)throw new Error('来源订单没有商品明细。')
 const seen=new Set<number>()
 const items=source.items.map((item:Row)=>{
  const sku=mappedSku(db,source,item)
  assertPhysicalSku(db,sku.id)
  const quantity=Number(item.quantity),price=Number(item.price)
  if(!Number.isSafeInteger(quantity)||quantity<=0||!Number.isFinite(price)||price<0)throw new Error('来源商品数量或金额无效。')
  if(seen.has(sku.id))throw new Error('来源订单同SKU有多行，请先合并。');seen.add(sku.id)
  return {skuId:sku.id,quantity,price,externalSkuId:item.externalSkuId??item.skuCode,externalProductId:item.externalProductId,skuSnapshot:skuSnapshot(db,sku.id)}
 })
 if(!Number.isFinite(source.totalPrice)||Math.abs(source.totalPrice-items.reduce((s:number,x:Row)=>s+x.price*x.quantity,0))>0.011)throw new Error('来源订单金额与明细不一致。')
 if(!table(db,'erp/customer').some(x=>x.id===source.customerId))throw new Error('来源客户未匹配ERP客户资料。')
 return items
}

function syncOne(db:Database,shop:Row,source:Row):Row {
 const key=sourceKey(shop,source),mapping=table(db,'oms/source-map').find(x=>x.key===key)
 const existing=mapping?get(db,'oms/order',mapping.omsOrderId):table(db,'oms/order').find(x=>x.sourceKey===key)
 if(existing&&mapping?.fingerprint===sourceFingerprint(source))return {status:'skipped',reason:'来源内容未变化',omsOrderId:existing.id}
 if(!existing){
  if(source.orderStatus==='cancelled'&&!shop.rules.importCancelled)return {status:'skipped',reason:'规则排除已取消订单'}
  if(source.paymentStatus!=='paid'&&!shop.rules.importUnpaid&&source.orderStatus!=='cancelled')return {status:'skipped',reason:'规则仅接收已支付订单'}
 }
 const detailed=existing&&table(db,'wms/shipment-order').find(x=>x.id===existing.taskId)?.work
 if(existing&&detailed&&source.orderStatus==='cancelled'&&existing.status!=='cancelled'){
  cancelDetailedFromSource(db,existing,'来源平台确认取消')
  Object.assign(existing,{sourceStatus:'cancelled',promiseAt:Number.isFinite(source.promiseAt)?source.promiseAt:existing?.promiseAt||source.createTime+(({taobao:24,jd:18,douyin:16,pdd:24} as Row)[shop.platform]||24)*3600000,sourceVersion:source.version,sourceSyncedAt:Date.now(),paymentStatus:source.paymentStatus})
  if(mapping)Object.assign(mapping,{fingerprint:sourceFingerprint(source),lastSyncTime:Date.now()})
  return {status:'updated',reason:'已接收来源取消，按仓内阶段处理截单',omsOrderId:existing.id}
 }
 if(existing?.reviewStatus==='approved'&&existing.sourceCommercialFingerprint!==commercialFingerprint(source))throw new Error('已审核订单的商品或金额发生变化，请人工核对；未覆盖原履约数据。')
 const items=existing && existing.sourceCommercialFingerprint===commercialFingerprint(source) ? existing.items : resolveItems(db,source).map((line:Row)=>{
  const previous=existing?.items.find((x:Row)=>x.skuId===line.skuId&&x.externalSkuId===line.externalSkuId)
  return previous?.skuSnapshot ? {...line,skuSnapshot:previous.skuSnapshot} : line
 })
 const fields={items,totalQuantity:items.reduce((s:number,x:Row)=>s+x.quantity,0),totalPrice:source.totalPrice,customerId:source.customerId,recipient:source.recipient,phone:source.phone,address:clone(source.address),paymentStatus:source.paymentStatus,sourceStatus:source.orderStatus,
  promiseAt:Number.isFinite(source.promiseAt)?source.promiseAt:existing?.promiseAt||source.createTime+(({taobao:24,jd:18,douyin:16,pdd:24} as Row)[shop.platform]||24)*3600000,sourceVersion:source.version,sourceSyncedAt:Date.now(),sourceCommercialFingerprint:commercialFingerprint(source)}
 let order=existing
 if(!order){
  order=nextOrder(db,{...fields,sourceType:'platform',platform:shop.platform,shopId:shop.id,shopName:shop.name,sourceOrderId:source.id,sourceBusinessNo:source.no,sourceKey:key,channel:PLATFORMS[shop.platform],status:source.orderStatus==='cancelled'?'cancelled':source.paymentStatus==='paid'?'pending_review':'pending_payment',remark:'平台渠道接收订单'})
  recordOrderEvent(order,'平台订单接收成功')
 }else{
  if(order.status==='completed'&&(source.orderStatus==='cancelled'||source.paymentStatus!=='paid'))throw new Error('仓库已出库，来源取消或退款需售后处理，不能回滚已完成履约。')
  Object.assign(order,fields)
  if(source.orderStatus==='cancelled'&&order.status!=='cancelled')handleOms(db,'cancel',{id:order.id},{note:'来源平台订单已取消'})
  else if(source.paymentStatus!=='paid'&&!['cancelled','completed'].includes(order.status)){
   if(['approved','fulfilling','exception'].includes(order.status))handleOms(db,'intercept',{id:order.id},{note:'来源支付状态已变化，暂停履约并核对'})
   else if(order.status!=='intercepted')order.status='pending_payment'
  }else if(order.status==='pending_payment'&&source.paymentStatus==='paid')order.status='pending_review'
  recordOrderEvent(order,'来源订单变更已同步')
 }
 const mapFields={key,sourceType:'platform',sourceOrderId:source.id,omsOrderId:order.id,fingerprint:sourceFingerprint(source),lastSyncTime:Date.now()}
 if(mapping)Object.assign(mapping,mapFields);else table(db,'oms/source-map').push({id:db.sequence++,...mapFields})
 return {status:existing?'updated':'created',reason:existing?'来源变更已更新':'已写入OMS订单池',omsOrderId:order.id}
}

function logResult(db:Database,kind:string,shopId:number|undefined,details:Row[],retryOf?:number){
 const counts={created:0,updated:0,skipped:0,failed:0};for(const row of details)counts[row.status as keyof typeof counts]++
 const log={id:db.sequence++,kind,shopId,retryOf,createTime:Date.now(),trigger:retryOf?'retry':'manual',...counts,details}
 table(db,'oms/sync-log').unshift(log);return log
}
function syncShop(db:Database,id:number,onlyIds?:number[],retryOf?:number){
 const shop=get(db,'oms/shop',id)
 const blocked=shopBlockReason(db,shop);if(blocked)throw new Error(blocked)
 const details:Row[]=[]
 for(const source of table(db,'oms/platform-order').filter(x=>x.shopId===shop.id&&(!onlyIds||onlyIds.includes(x.id)))){
  const next=clone(db)
  try{
   const result=syncOne(next,get(next,'oms/shop',id),get(next,'oms/platform-order',source.id))
   db.tables=next.tables;db.sequence=next.sequence
   Object.assign(get(db,'oms/platform-order',source.id),{syncStatus:result.status==='skipped'?'skipped':'success',lastSyncTime:Date.now(),syncReason:result.reason,omsOrderId:result.omsOrderId})
   details.push({sourceOrderId:source.id,sourceNo:source.no,...result})
  }catch(error){
   const reason=(error as Error).message
   Object.assign(get(db,'oms/platform-order',source.id),{syncStatus:'failed',lastSyncTime:Date.now(),syncReason:reason})
   details.push({sourceOrderId:source.id,sourceNo:source.no,status:'failed',reason})
  }
 }
 get(db,'oms/shop',id).lastSyncTime=Date.now()
 return logResult(db,'platform',id,details,retryOf)
}
function importErp(db:Database,ids:number[],retryOf?:number){
 if(!ids.length)throw new Error('请选择销售订单。')
 const details:Row[]=[]
 for(const id of [...new Set(ids)]){
  const erp=table(db,'erp/sale-order').find(x=>x.id===id)
  if(!erp){details.push({sourceOrderId:id,status:'failed',reason:'ERP销售单不存在'});continue}
  const linked=table(db,'oms/order').find(x=>x.erpOrderId===id)
  if(linked){details.push({sourceOrderId:id,sourceNo:erp.no,status:'skipped',reason:'该销售单已接入或由OMS生成',omsOrderId:linked.id});continue}
  const reason=erpIntakeReason(db,erp)
  if(reason){details.push({sourceOrderId:id,sourceNo:erp.no,status:'failed',reason});continue}
  const order=nextOrder(db,{sourceType:'erp',sourceKey:`erp:${erp.id}`,sourceBusinessNo:erp.no,erpOrderId:erp.id,customerId:erp.customerId,channel:'ERP销售',paymentStatus:'not_applicable',reviewStatus:'approved',status:'approved',
   sourceSyncedAt:Date.now(),sourceAmounts:{totalPrice:erp.totalPrice,totalProductPrice:erp.totalProductPrice,discountPrice:erp.discountPrice,discountPercent:erp.discountPercent},
   items:erp.items.map((x:Row)=>({skuId:x.productId,quantity:Number(x.count),price:Number(x.productPrice),lineTotal:x.totalPrice,skuSnapshot:x.skuSnapshot??skuSnapshot(db,x.productId,x)})),totalQuantity:erp.totalCount,totalPrice:erp.totalPrice,remark:erp.remark||'ERP销售订单接入'})
  erp.omsOrderId=order.id;recordOrderEvent(order,'接收已审核ERP销售单，沿用原单据，不再次生成销售单')
  table(db,'oms/source-map').push({id:db.sequence++,key:order.sourceKey,sourceType:'erp',erpOrderId:erp.id,omsOrderId:order.id,lastSyncTime:Date.now()})
  details.push({sourceOrderId:id,sourceNo:erp.no,status:'created',reason:'已接入OMS待履约池',omsOrderId:order.id})
 }
 return logResult(db,'erp',undefined,details,retryOf)
}

export function handleChannel(db:Database,action:string,params:Row,data:Row):any {
 if(action==='sku-mapping-save')return saveSkuMapping(db,params.id==null?undefined:Number(params.id),data)
 if(action==='shop-create'){
  const platform=String(data.platform),code=String(data.code||'').trim(),name=String(data.name||'').trim()
  if(!PLATFORMS[platform]||!name||!/^[A-Za-z0-9_-]{2,40}$/.test(code))throw new Error('请选择平台、填写店铺名称和2至40位字母数字店铺编号。')
  if(table(db,'oms/shop').some(x=>x.platform===platform&&x.code===code))throw new Error('该平台店铺编号已存在；已解除的店铺请重新连接原记录。')
  const shop={id:db.sequence++,platform,code,name,connection:'pending',enabled:false,rules:defaultRules(),createTime:Date.now(),lastSyncTime:null}
  table(db,'oms/shop').unshift(shop);seedPlatformOrders(db,shop);return shop
 }
 if(['authorize','enable','disable','unbind','configure'].includes(action)){
  const shop=get(db,'oms/shop',params.id)
  if(action==='authorize'){const reason=appBlockReason(db,shop.platform);if(reason)throw new Error(reason);Object.assign(shop,{connection:'connected',enabled:true,authorizationStatus:'authorized',authorizedTime:Date.now(),authorizationExpiresAt:Date.now()+30*86400000,appGeneration:appFor(db,shop.platform)!.generation})}
  if(action==='enable'){if(shop.connection!=='connected')throw new Error('请先完成店铺接入。');shop.enabled=true}
  if(action==='disable')shop.enabled=false
  if(action==='unbind')Object.assign(shop,{connection:'unbound',authorizationStatus:'unbound',enabled:false})
  if(action==='configure'){
   const intervalMinutes=Number(data.intervalMinutes)
   if(![5,15,30,60].includes(intervalMinutes))throw new Error('同步周期应为5、15、30或60分钟。')
   shop.rules={importUnpaid:!!data.importUnpaid,importCancelled:!!data.importCancelled,autoSyncEnabled:!!data.autoSyncEnabled,intervalMinutes}
  }
  return shop
 }
 if(action==='source-update'){
  const source=get(db,'oms/platform-order',params.id)
  if(!['paid','unpaid','refunded'].includes(data.paymentStatus)||!['open','cancelled'].includes(data.orderStatus))throw new Error('来源状态无效。')
  if(!data.items?.length||data.items.some((x:Row)=>!String(x.skuCode||'').trim()||!Number.isSafeInteger(Number(x.quantity))||Number(x.quantity)<=0||!Number.isFinite(Number(x.price))||Number(x.price)<0))throw new Error('请填写有效SKU、数量和单价。')
  if(!String(data.recipient||'').trim()||!String(data.address?.detail||'').trim())throw new Error('请填写收货人及配送地址。')
  Object.assign(source,{paymentStatus:data.paymentStatus,orderStatus:data.orderStatus,items:data.items.map((x:Row)=>({skuCode:String(x.skuCode).trim(),externalProductId:String(x.externalProductId??'').trim()||undefined,quantity:Number(x.quantity),price:Number(x.price)})),recipient:String(data.recipient),address:clone(data.address),updateTime:Date.now(),version:source.version+1})
  source.totalPrice=Number(source.items.reduce((s:number,x:Row)=>s+x.quantity*x.price,0).toFixed(2));return source
 }
 if(action==='sync')return syncShop(db,Number(params.id))
 if(action==='erp-import')return importErp(db,(data.ids||[]).map(Number))
 if(action==='retry'){
  const log=get(db,'oms/sync-log',params.id),ids=log.details.filter((x:Row)=>x.status==='failed').map((x:Row)=>x.sourceOrderId)
  if(!ids.length)throw new Error('该批次没有失败记录。')
  return log.kind==='platform'?syncShop(db,log.shopId,ids,log.id):importErp(db,ids,log.id)
 }
 throw new Error('该渠道操作暂未开放。')
}
