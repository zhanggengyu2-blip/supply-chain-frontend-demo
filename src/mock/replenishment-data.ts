import type { Database, Row } from './seed.ts'
import { skuById, assertPhysicalSku } from './master-data.ts'

export const dayMs = 86400000
export function localDay(time = Date.now()) {
  const d = new Date(time)
  return new Date(time - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
}
export function plus(day: string, days: number) {
  return new Date(Date.parse(day) + days * dayMs).toISOString().slice(0, 10)
}
export const rows = (db: Database, key: string) => db.tables[key] || []
export function requireRecord(db: Database, key: string, id: number) {
  const row = rows(db, key).find(r => r.id === id)
  if (!row) throw Error('关联资料不存在，请刷新后重新选择。')
  return row
}
function integer(value: unknown, min = 0, max = 10000000) {
  if (!Number.isSafeInteger(value) || Number(value) < min || Number(value) > max) throw Error('数量或天数超出有效范围。')
  return Number(value)
}
function dateValue(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)) || plus(value, 0) !== value) throw Error('请填写有效日期。')
  return value
}
export const strategyNames: Record<string,string> = {periodic:'定期补货', reorder:'再订货点', fixed:'固定采购量', demand:'按需采购'}
export function initializeReplenishment(db: Database) {
  if (db.tables['plan/default']) return false
  const t=db.tables
  t['plan/default']=[{buffer:3, lead:12, review:7}]
  for(const key of ['policy','vendor','relation','request','session','report','archive']) t['plan/'+key]=[]
  const today=localDay()
  // 独立的历史渠道汇总。当前 OMS 单据另按 ID 及实际履约仓计算。
  for(const [skuId,warehouseId,recent,previous,older] of [[1,1,10,9,8],[1,2,0,1,1],[1,3,2,2,2],[2,1,0,2,4],[2,2,1,2,3],[3,1,3,3,3]]) {
    if(!rows(db,'erp/product').some(p=>p.id===skuId && p.barCode==='BC'+String(skuId).padStart(6,'0')) || !rows(db,'erp/warehouse').some(w=>w.id===warehouseId)) continue
    t['plan/archive'].push({skuId,warehouseId,start:plus(today,-400),end:plus(today,-1),bands:[
      {from:plus(today,-400),to:plus(today,-61),perDay:older},
      {from:plus(today,-60),to:plus(today,-31),perDay:previous},
      {from:plus(today,-30),to:plus(today,-1),perDay:recent}]})
  }
  return true
}

export function initializeStockAlertHistory(db: Database) {
  if (db.stockAlertHistoryReady) return false
  const profiles: Record<string, [number, number, number]> = {
    '2/3': [34, 31, 28],
    '3/2': [3, 3, 3],
    '5/1': [35, 33, 30],
    '6/1': [41, 39, 36]
  }
  const archive = rows(db, 'plan/archive')
  const catalog = rows(db, 'erp/product').filter(product =>
    product.id >= 1 && product.id <= 16 && product.barCode === 'BC' + String(product.id).padStart(6, '0'))
  const warehouses = rows(db, 'erp/warehouse').filter(warehouse =>
    warehouse.id >= 1 && warehouse.id <= 3 && warehouse.code === 'WH-00' + warehouse.id)
  const photoProducts = ['保温杯', '收纳盒', '便携雨伞', '帆布袋', '桌面支架', '便签本']
  const cut = localDay()
  for (const product of catalog) {
    if (photoProducts[product.id - 1] === product.name && !Object.hasOwn(product, 'imageUrl')) {
      product.imageUrl = `products/${product.id}.jpg`
    }
    for (const warehouse of warehouses) {
      if (archive.some(record => record.skuId === product.id && record.warehouseId === warehouse.id)) continue
      const businessKey = product.id + '/' + warehouse.id
      const base = 4 + (product.id * 7 + warehouse.id * 3) % 10
      const [recent, previous, older] = profiles[businessKey] ?? [base, base + 1, base - 1]
      archive.push({ skuId: product.id, warehouseId: warehouse.id, start: plus(cut, -400), end: plus(cut, -1), bands: [
        { from: plus(cut, -400), to: plus(cut, -61), perDay: older },
        { from: plus(cut, -60), to: plus(cut, -31), perDay: previous },
        { from: plus(cut, -30), to: plus(cut, -1), perDay: recent }
      ] })
    }
  }
  db.stockAlertHistoryReady = true
  return true
}
export function policyFor(db:Database,skuId:number,supplierId?:number) {
  const defaults=rows(db,'plan/default')[0], p=rows(db,'plan/policy').find(r=>r.skuId===skuId)||{}
  const vendor=supplierId??p.supplierId
  const rel=rows(db,'plan/relation').find(r=>r.skuId===skuId && r.supplierId===vendor)
  const master=rows(db,'plan/vendor').find(r=>r.supplierId===vendor)
  return {buffer:p.buffer??defaults.buffer, review:p.review??defaults.review, lead:rel?.lead??master?.lead??defaults.lead,
    leadSource:rel?.lead!=null?'SKU 供货交期':master?.lead!=null?'供应商默认交期':'企业默认交期',
    supplierId:vendor, supplierName:rows(db,'erp/supplier').find(s=>s.id===vendor)?.name||'未指定',
    strategy:p.strategy??'periodic', target:p.target??0, fixed:p.fixed??0, moq:rel?.moq??1, multiple:rel?.multiple??1}
}
function replace(db:Database,key:string,fields:Row,data:Row) {
  const table=rows(db,key), i=table.findIndex(r=>Object.entries(fields).every(([k,v])=>r[k]===v))
  if(i<0)table.push({...fields,...data}); else table[i]={...fields,...data}
}
export function saveSettings(db:Database,action:string,d:Row) {
  if(action==='defaults'){
    db.tables['plan/default']=[{buffer:integer(d.buffer,0,365),lead:integer(d.lead,1,365),review:integer(d.review,1,365)}]
    return
  }
  if(action==='vendor'||action==='relation'||d.supplierId!=null)requireRecord(db,'erp/supplier',d.supplierId)
  if(action==='vendor'){
    replace(db,'plan/vendor',{supplierId:d.supplierId},{lead:d.lead==null?null:integer(d.lead,1,365)})
    return
  }
  skuById(db,d.skuId,true)
  if(action==='relation'){
    replace(db,'plan/relation',{skuId:d.skuId,supplierId:d.supplierId},{lead:d.lead==null?null:integer(d.lead,1,365),moq:integer(d.moq,1),multiple:integer(d.multiple,1)})
    return
  }
  if(!Object.hasOwn(strategyNames,d.strategy))throw Error('采购方式无效。')
  if(d.supplierId!=null&&!rows(db,'plan/relation').some(r=>r.skuId===d.skuId&&r.supplierId===d.supplierId))throw Error('请先维护该商品的供应商供货关系。')
  replace(db,'plan/policy',{skuId:d.skuId},{supplierId:d.supplierId,buffer:d.buffer==null?null:integer(d.buffer,0,365),
    review:d.review==null?null:integer(d.review,1,365),strategy:d.strategy,
    target:integer(d.target??0,d.strategy==='reorder'?1:0),fixed:integer(d.fixed??0,d.strategy==='fixed'?1:0)})
}
export function requestAction(db:Database,action:string,d:Row) {
  const list=rows(db,'plan/request'), now=Date.now()
  if(action==='request'){
    const sku=skuById(db,d.skuId,true)
    assertPhysicalSku(db,sku.id)
    if(!String(d.purpose||'').trim())throw Error('请填写采购用途。')
    const old=d.id?requireRecord(db,'plan/request',d.id):undefined
    if(old && old.state!=='草稿')throw Error('只有草稿可以编辑。')
    const id=old?.id??db.sequence++
    const warehouseId = d.warehouseId ?? old?.warehouseId
    const warehouse = warehouseId == null ? undefined : requireRecord(db,'erp/warehouse',warehouseId)
    const record={id,no:'PR-'+id,skuId:sku.id,name:sku.name,warehouseId:warehouse?.id,quantity:integer(d.quantity,1),need:dateValue(d.need),purpose:d.purpose.trim(),state:'草稿',history:[],time:now}
    if(old)Object.assign(old,record);else list.unshift(record)
    return id
  }
  const row=requireRecord(db,'plan/request',d.id)
  if(action==='submit'){
    if(row.state!=='草稿')throw Error('申请已经提交。')
    row.history.push({actor:'采购员',time:now,quantity:row.quantity,note:row.purpose,result:'已提交'})
    row.state='审批中'
  } else {
    if(row.state!=='审批中'||!['通过','驳回'].includes(d.result))throw Error('当前没有可接收的审批结果。')
    const quantity=integer(d.quantity,d.result==='通过'?1:0,row.history.at(-1).quantity)
    if(!String(d.note||'').trim())throw Error('请填写节点意见。')
    const last=row.history.length===2
    row.history.push({actor:last?'采购经理':'采购主管',time:now,quantity,note:d.note.trim(),result:d.result})
    if(last||d.result==='驳回')row.state=d.result==='通过'?'已通过':'已驳回'
  }
  return row.id
}
export const outstanding=(b:Row)=>Math.max(0,b.quantity-(b.received||0)-(b.closed||0))
export function orderDay(value:unknown){
  const time=typeof value==='number'||/^\d{11,14}$/.test(String(value))?Number(value):Date.parse(String(value))
  return Number.isFinite(time)?localDay(time):localDay()
}
export function openLineQuantity(line:Row){
  const closed=(line.batches||[]).reduce((sum:number,b:Row)=>sum+Number(b.closed||0),0)
  return Math.max(0,line.count-(line.inCount||0)-closed)
}
export function defaultBatch(db:Database,po:Row,line:Row,warehouseId:number,qty:number) {
  const initial=plus(orderDay(po.orderTime),policyFor(db,line.productId,po.supplierId).lead)
  return {id:db.sequence++,warehouseId,quantity:qty,initial,latest:initial,promised:'',received:0,closed:0,history:[]}
}
export function planLine(db:Database,d:Row) {
  const po=requireRecord(db,'erp/purchase-order',d.poId), line=po.items.find((r:Row)=>r.id===d.lineId)
  if(!line || ![10,20].includes(po.status))throw Error('采购订单行不可维护。')
  const old:Row[]=line.batches||[], historic=(line.inCount||0)-old.reduce((s,b)=>s+b.received,0)
  const used=new Set<number>()
  const batches=(d.batches as Row[]).map(input=>{
    requireRecord(db,'erp/warehouse',input.warehouseId)
    const before=old.find(b=>b.id===input.id)
    if(input.id && (!before||used.has(input.id)))throw Error('批次标识失效或重复。')
    const b=before??defaultBatch(db,po,line,input.warehouseId,input.quantity)
    used.add(b.id)
    if(b.received && b.warehouseId!==input.warehouseId)throw Error('已入库批次不能更换仓库。')
    const quantity=Number(input.quantity), closed=Number(input.closed||0)
    if(!Number.isFinite(quantity)||quantity<=0||!Number.isFinite(closed)||closed<0||quantity<b.received+closed)throw Error('计划数量不能小于已入库与关闭数量之和。')
    const latest=input.latest===undefined?b.initial:input.latest?dateValue(input.latest):''
    const promised=input.promised?dateValue(input.promised):''
    return {...b,warehouseId:input.warehouseId,quantity,closed,latest,promised,
      history:[...b.history,{time:Date.now(),quantity,closed,latest,promised,warehouseId:input.warehouseId}]}
  })
  if(old.some(b=>!used.has(b.id)))throw Error('历史批次必须保留，可关闭未交数量。')
  if(batches.reduce((s,b)=>s+b.quantity,historic)>line.count+1e-8)throw Error('交货计划超过订单行数量。')
  line.batches=batches
}
export function receiveBatches(line:Row,warehouseId:number,quantity:number,order:Row,detail:Row) {
  const batches:Row[]=line.batches||[]
  if(!batches.length)return
  const historic=(line.inCount||0)-batches.reduce((s,b)=>s+b.received,0)
  const unplanned=line.count-historic-batches.reduce((s,b)=>s+b.quantity,0)
  let left=quantity
  for(const b of batches.filter(b=>b.warehouseId===warehouseId && (!detail.batchId||b.id===detail.batchId)).sort((a,b)=>(a.latest||'9999').localeCompare(b.latest||'9999')||a.id-b.id)){
    const count=Math.min(left,outstanding(b))
    if(count<=0)continue
    b.received+=count
    ;(b.receipts??=[]).push({id:order.id,no:order.no,quantity:count,time:Date.now()})
    left-=count
  }
  if(left>(detail.batchId?0:unplanned)+1e-8)throw Error('本仓交货计划剩余量不足，请核对目标仓、关闭量及批次。')
}

