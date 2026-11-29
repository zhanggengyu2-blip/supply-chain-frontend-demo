import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { dispatch, resetDatabase, snapshot } from '../src/mock/engine.ts'
import { inventoryBuckets, binsFor } from '../src/mock/fulfillment-stock.ts'
import { STORAGE_KEY, type Row } from '../src/mock/seed.ts'

const db = () => snapshot()
const table = (key: string) => db().tables[key] || []
const order = (id: number) => table('oms/order').find(x => x.id === id)!
const task = (id: number) => table('wms/shipment-order').find(x => x.id === order(id).taskId)!
const action = (name: string, id?: number, data: Row = {}) =>
  dispatch({ url: '/oms/fulfillment/' + name, params: { id }, data })
const legacy = (name: string, id: number, data: Row = {}) =>
  dispatch({ url: '/oms/order/' + name, params: { id }, data })
const ship = (id: number) => dispatch({ url: '/wms/shipment-order/complete', params: { id: task(id).id } })
const prepare = async (key: string) => (await action('prepare-case', undefined, { key })).orderId as number
const route = (id: number) => action('route', id, { warehouseId: 1 })
const scan = (id: number) => ({ scan: task(id).work.container })
const picking = (id: number) => table('wms/picking-task').find(x => x.taskId === task(id).id && x.type === 'original')!
const buckets = (id: number, warehouseId = task(id)?.warehouseId ?? 1) => inventoryBuckets(db(), warehouseId, order(id).items[0].skuId)
function reconcile(id: number, expected: number[], warehouseId?: number) {
  const stock = buckets(id, warehouseId)
  assert.deepEqual([stock.physical, stock.available, stock.reserved, stock.picked, stock.isolated, stock.restricted], expected)
  assert.equal(stock.physical, stock.available + stock.reserved + stock.picked + stock.isolated + stock.restricted)
  const bins = binsFor(db(), warehouseId ?? task(id).warehouseId, order(id).items[0].skuId)
  if (bins.length) assert.equal(bins.reduce((n,x)=>n+x.quantity,0)+stock.picked+stock.isolated,stock.physical)
}
async function toReady(id: number) {
  await route(id)
  await action('accept', id)
}
async function pickAll(id: number) {
  await action('start-pick', id)
  for (const line of picking(id).lines) await action('pick-line', id, { allocationId: line.allocationId, quantity: line.quantity, ...scan(id) })
}
async function pack(id: number) {
  await action('verify-scan', id, scan(id))
  await action('pack', id)
}
async function supplements(id: number) {
  const ticket = table('wms/picking-task').find(x => x.taskId === task(id).id && x.type === 'supplement' && x.status === 'pending')!
  for (const line of ticket.lines) await action('supplement', id, { pickId: ticket.id, scan: line.bin })
  return ticket
}
async function requestStop(id: number) {
  await action('request-cancel', id, { note: '客户确认取消' })
  return action('confirm-cancel', id)
}
beforeEach(() => resetDatabase())

test('A1 原仓不足自动选华南，先预占，接单后关闭并保留原因', async () => {
  const id = await prepare('A1')
  const decision = await route(id)
  assert.equal(decision.selectedId, 2)
  assert.ok(decision.candidates.find(x => x.warehouseId === 1).reasons.includes('可用库存不足'))
  assert.equal(decision.candidates.find(x => x.warehouseId === 2).extra, 8)
  reconcile(id,[5,5,0,0,0,0],1)
  reconcile(id,[20,13,7,0,0,0],2)
  assert.equal(task(id).work.stage,'awaiting')
  await assert.rejects(action('start-pick',id),/已接单/)
  await action('accept',id)
  assert.equal(table('oms/exception').find(x=>x.orderId===id).status,'resolved')
  assert.equal(table('oms/fulfillment').find(x=>x.orderId===id).shipmentId,task(id).id)
  await assert.rejects(route(id))
  await pickAll(id)
  await pack(id)
  await ship(id)
  reconcile(id,[13,13,0,0,0,0],2)
})

test('A1 成本超额保留人工决策，不能选库存不够的仓', async () => {
  const id = await prepare('A1')
  const decision=await action('route',id,{warehouseId:1,maxExtraFreight:5})
  assert.equal(decision.selectedId,undefined)
  await assert.rejects(action('approve-route',id,{warehouseId:1,note:'检查'}),/仍须符合/)
  const selected=await action('approve-route',id,{warehouseId:2,note:'主管批准额外运费'})
  assert.equal(selected.selectedId,2)
})

test('A3 先拣后分按承诺及分配确定短拣订单，补拣和盘点独立', async () => {
  const id = await prepare('A3'), peer = order(id).peerOrderId
  await toReady(id)
  await toReady(peer)
  const wave = await action('wave',id,{mode:'aggregate',taskIds:[task(peer).id]})
  await action('start-pick',id)
  const skuId = order(id).items[0].skuId
  await action('wave-pick',id,{skuId,bin:'A-01',quantity:7})
  assert.equal(task(peer).work.stage,'review')
  assert.equal(task(id).work.stage,'short')
  const recorded=table('wms/wave').find(x=>x.id===wave.id)!
  assert.deepEqual(recorded.history[0].affectedIds,[id])
  assert.equal(recorded.status,'done')
  assert.equal(picking(id).lines[0].actual,5)
  const check=table('wms/bin-check')[0]
  assert.equal(check.status,'pending')
  reconcile(id,[30,19,2,7,0,2])
  await supplements(id)
  assert.equal(task(id).work.stage,'review')
  assert.equal(task(peer).work.stage,'review')
  assert.equal(table('wms/bin-check')[0].status,'pending')
  await action('count-bin',id,{checkId:check.id,quantity:0,note:'实物复盘确认短少2件'})
  reconcile(id,[28,19,0,9,0,0])
  await pack(id)
  await ship(id)
  await pack(peer)
  await ship(peer)
  reconcile(id,[19,19,0,0,0,0])
})

test('A3 全仓不能补足，保留核查并转 OMS，退拣后方可重分', async () => {
  const id=await prepare('A3')
  await toReady(id)
  const skuId=order(id).items[0].skuId
  const wms = await dispatch({ url:'/wms/shipment-order/create',data:{
    no:'CK-LAST-NORMAL',warehouseId:1, merchantId:101, details:[{skuId,quantity:23,price:12}]
  }})
  await dispatch({url:'/wms/shipment-order/complete',params:{id:wms}})
  await action('start-pick',id)
  const line=picking(id).lines[0]
  await action('pick-line',id,{allocationId:line.allocationId,quantity:5})
  assert.equal(table('oms/exception').find(x=>x.orderId===id)?.owner,'订单运营')
  await assert.rejects(action('reroute-short',id,{...scan(id),quantity:4,note:'确认'}),/实物退拣/)
  await action('reroute-short',id,{...scan(id),quantity:5,note:'已归还原仓'})
  assert.equal(order(id).status,'approved')
  assert.equal(table('wms/bin-check')[0].status,'pending')
  assert.equal((await route(id)).selectedId,2)
})

test('A4 拣货中取消，在复核扫码截停并确认实物回库', async () => {
  const id=await prepare('A4')
  await toReady(id)
  await action('start-pick',id)
  const line=picking(id).lines[0]
  await action('request-cancel',id,{note:'客户申请'})
  assert.equal(order(id).cancellation.status,'requested')
  await action('confirm-cancel',id)
  await action('pick-line',id,{allocationId:line.allocationId,quantity:2})
  reconcile(id,[30,28,0,2,0,0])
  await assert.rejects(action('verify-scan',id,scan(id)),/待截单/)
  await assert.rejects(ship(id),/待截单/)
  await action('stop-scan',id,scan(id))
  assert.equal(task(id).work.stage,'returning')
  await assert.rejects(action('return-pick',id,{...scan(id),quantity:1}),/数量/)
  reconcile(id,[30,28,0,2,0,0])
  await action('return-pick',id,{...scan(id),quantity:2})
  reconcile(id,[30,30,0,0,0,0])
  assert.equal(order(id).cancellation.status,'succeeded')
  assert.equal(table('oms/cancellation')[0].status,'succeeded')
  assert.equal(task(id).status,5)
  await assert.rejects(ship(id))
})

test('A4 未下发、未入波次、未开拣波次以及复核后阶段均按规则截停', async () => {
  let id=await prepare('A4')
  assert.equal((await requestStop(id)).status,'succeeded')
  id=(await action('reset-case',undefined,{key:'A4'})).orderId
  await toReady(id)
  assert.equal((await requestStop(id)).status,'succeeded')
  reconcile(id,[30,30,0,0,0,0])
  id=(await action('reset-case',undefined,{key:'A4'})).orderId
  await toReady(id)
  const wave=await action('wave',id,{mode:'separate'})
  assert.equal((await requestStop(id)).status,'succeeded')
  assert.deepEqual(table('wms/wave').find(x=>x.id===wave.id)?.taskIds,[])
  id=(await action('reset-case',undefined,{key:'A4'})).orderId
  await toReady(id)
  await pickAll(id)
  await pack(id)
  assert.equal((await requestStop(id)).status,'processing')
  await assert.rejects(ship(id),/待截单/)
  await action('stop-scan',id,scan(id))
  await action('return-pick',id,{...scan(id),quantity:2})
  assert.equal(order(id).status,'cancelled')
})

test('A4 已交接截单失败并登记售后结果，绝不回滚出库', async () => {
  const id=await prepare('A4')
  await toReady(id);await pickAll(id);await pack(id);await ship(id)
  await action('handoff',id,{carrier:'区域配送'})
  const request=await requestStop(id)
  assert.equal(request.status,'failed')
  assert.equal(request.followUp,'待物流拦截')
  await action('carrier-result',id,{note:'承运商已离场',stopped:false})
  assert.match(order(id).cancellation.result,/转售后/)
  assert.equal(order(id).status,'completed')
  reconcile(id,[28,28,0,0,0,0])
})

test('A5 风险通知、运营确认和实际出库结案按两个截止字段留痕', async () => {
  const id=await prepare('A5')
  await toReady(id)
  assert.ok(order(id).promiseAt>order(id).internalDeadline)
  const notice=await action('notify-risk',id,{note:'货品复核排队，需运营跟进'})
  assert.equal(notice.stageAtNotice,'ready')
  await assert.rejects(action('notify-risk',id,{note:'重复'}),/已有/)
  await action('acknowledge-risk',id,{note:'已确认优先级'})
  await pickAll(id);await pack(id);await ship(id)
  assert.equal(table('oms/exception').find(x=>x.id===notice.id)?.status,'resolved')
  assert.equal(order(id).timingResult.overdue,false)
  assert.equal(order(id).timingResult.shippedAt,order(id).wmsShippedAt)
})

test('A6 10件苹果按互斥库存桶核对，补拣保留原任务，出库与报废分别扣减', async () => {
  const id=await prepare('A6')
  await toReady(id)
  reconcile(id,[10,8,2,0,0,0])
  const wave=await action('wave',id,{mode:'separate'})
  await pickAll(id)
  const original=picking(id)
  reconcile(id,[10,8,0,2,0,0])
  await assert.rejects(action('review-issue',id,{scan:'错误容器',skuId:order(id).items[0].skuId,quantity:1,type:'damaged',note:'破损'}),/扫描/)
  await action('review-issue',id,{...scan(id),skuId:order(id).items[0].skuId,quantity:1,type:'damaged',note:'挤压破损'})
  reconcile(id,[10,7,1,1,1,0])
  await assert.rejects(ship(id))
  const ticket=await supplements(id)
  await assert.rejects(action('supplement',id,{pickId:ticket.id,scan:ticket.lines[0].bin}),/已完成/)
  reconcile(id,[10,7,0,2,1,0])
  assert.equal(picking(id).id,original.id)
  assert.equal(table('wms/wave').find(x=>x.id===wave.id)?.status,'done')
  await pack(id);await ship(id)
  reconcile(id,[8,7,0,0,1,0])
  await assert.rejects(ship(id))
  const isolation=table('wms/isolation')[0]
  await action('dispose',id,{isolationId:isolation.id,result:'scrap',note:'库存主管核准'})
  reconcile(id,[7,7,0,0,0,0])
  await assert.rejects(action('dispose',id,{isolationId:isolation.id,result:'scrap',note:'重复'}))
})

test('A6 错货回库独立核对，少货挂待核查，而非直接扣实物', async () => {
  const id=await prepare('A6')
  await toReady(id);await pickAll(id)
  await action('review-issue',id,{...scan(id),skuId:order(id).items[0].skuId,quantity:1,type:'wrong',wrongSkuId:1,wrongBin:'A-01',note:'错扫实物已确认'})
  const wrong=table('wms/isolation').find(x=>x.kind==='wrong_return')!
  const target=table('wms/isolation').find(x=>x.kind==='wrong')!
  await supplements(id)
  await assert.rejects(action('verify-scan',id,scan(id)),/待回库/)
  await action('dispose',id,{isolationId:wrong.id,result:'return',note:'实物退回原位'})
  await action('dispose',id,{isolationId:target.id,result:'loss',note:'库存主管核实短少'})
  await pack(id);await ship(id)
  reconcile(id,[7,7,0,0,0,0])
})

test('A7 出库事实与OMS投影分离，回传补偿幂等且不重复出库', async () => {
  const id=await prepare('A7')
  await toReady(id);await pickAll(id);await pack(id);await ship(id)
  assert.equal(task(id).status,4)
  assert.equal(order(id).status,'fulfilling')
  assert.equal(table('wms/shipment-event')[0].status,'failed')
  const before=db()
  await action('compensate',id)
  assert.equal(order(id).status,'completed')
  assert.equal(table('wms/shipment-event')[0].attempts,2)
  assert.deepEqual(db().tables['wms/inventory'],before.tables['wms/inventory'])
  assert.deepEqual(db().tables['wms/shipment-order'],before.tables['wms/shipment-order'])
  assert.deepEqual(db().tables['erp/sale-order'],before.tables['erp/sale-order'])
  await action('compensate',id)
  assert.equal(table('wms/shipment-event')[0].attempts,2)
  await assert.rejects(ship(id))
})

test('A7 核对数量冲突转人工，以及刷新恢复和独立场景重置', async () => {
  const a7=await prepare('A7'), a1=await prepare('A1')
  await route(a1)
  await toReady(a7);await pickAll(a7);await pack(a7);await ship(a7)
  const original=db()
  const persisted=structuredClone(original)
  persisted.tables['wms/shipment-event'][0].items[0].quantity++
  const storage=new Map([[STORAGE_KEY,JSON.stringify(persisted)]])
  globalThis.localStorage={getItem:(key:string)=>storage.get(key)||null,setItem:(key:string,value:string)=>storage.set(key,value)} as Storage
  try {
    // @ts-expect-error 独立模块实例用于模拟页面重载
    const isolated=await import('../src/mock/engine.ts?fulfillment-reload')
    assert.equal(isolated.snapshot().tables['oms/order'].find(x=>x.id===a7)?.status,'fulfilling')
    const result=await isolated.dispatch({url:'/oms/fulfillment/compensate',params:{id:a7}})
    assert.equal(result.status,'manual')
    assert.deepEqual(isolated.snapshot().tables['wms/inventory'],original.tables['wms/inventory'])
  } finally { Reflect.deleteProperty(globalThis,'localStorage') }
  const previous=task(a1)
  await action('reset-case',undefined,{key:'A7'})
  assert.deepEqual(task(a1),previous)
  assert.equal(table('oms/order').some(x=>x.id===a7),false)
})

test('旧差异叠加拦截不能通过解除拦截绕过重拣复核', async () => {
  const id=8002
  await legacy('allocate',id,{warehouseId:1});await legacy('pick',id);await legacy('verify',id)
  await legacy('report-difference',id,{note:'差异'})
  await legacy('intercept',id,{note:'暂缓'})
  const intercept=table('oms/exception').find(x=>x.orderId===id&&x.type==='intercept')!
  await legacy('resolve',id,{exceptionId:intercept.id,resolution:'continue',note:'客户确认'})
  await assert.rejects(ship(id))
  assert.equal(table('oms/exception').find(x=>x.orderId===id&&x.type==='stock_difference')?.status,'open')
})

test('A7 自动核对尊重15秒容忍窗口，成功后只应用一次', async () => {
  const id=await prepare('A7')
  await toReady(id);await pickAll(id);await pack(id);await ship(id)
  const first=await action('auto-compensate',id)
  assert.equal(first.attempts,1)
  assert.equal(order(id).status,'fulfilling')
  const original=Date.now
  try{
    Date.now=()=>first.shippedAt+16000
    await action('auto-compensate',id)
    assert.equal(order(id).status,'completed')
    const fulfilled=table('oms/fulfillment').find(x=>x.orderId===id)!
    assert.equal(fulfilled.omsStatus,'completed')
    await action('auto-compensate',id)
    assert.equal(table('wms/shipment-event')[0].attempts,2)
  }finally{Date.now=original}
})

test('同一库存链阻止错 SKU、悬空商品和关联采购入库数量不一致', async () => {
  await assert.rejects(dispatch({url:'/erp/product/create',data:{
    name:'错误商品',skuCode:' sku-001 ',categoryId:1,unitId:1,status:0
  }}),/唯一/)
  const productId=await dispatch({url:'/erp/product/create',data:{name:'无库存待审商品',skuCode:'SKU-AUDIT-NEW',status:0,unitId:1,categoryId:1}})
  const pending=await dispatch({url:'/oms/order/create',data:{
    channel:'直营网店',customerId:101,items:[{skuId:productId,quantity:1,price:20}]
  }})
  await assert.rejects(dispatch({url:'/erp/product/delete',params:{id:productId}}),/业务引用/)
  assert.equal(order(pending.id).status,'pending_review')
  const receipt=table('wms/receipt-order').find(x=>x.id===4010)!
  receipt.details[0].quantity=5
  await dispatch({url:'/wms/receipt-order/update',params:{id:4010},data:receipt})
  const state=db()
  await assert.rejects(dispatch({url:'/wms/receipt-order/complete',params:{id:4010}}),/不一致/)
  assert.deepEqual(db(),state)
})

test('A5 超时出库保留仓内期限、实际时间及运营处理原因', async () => {
  const id=await prepare('A5')
  await toReady(id)
  const cutoff=order(id).internalDeadline
  const now=Date.now
  try{
    Date.now=()=>cutoff+60_000
    await action('notify-risk',id,{note:'复核工位发生积压'})
    await action('acknowledge-risk',id,{note:'已协调并保留延误原因'})
    await pickAll(id);await pack(id);await ship(id)
    assert.equal(order(id).timingResult.overdue,true)
    assert.equal(order(id).timingResult.shippedAt,cutoff+60_000)
    assert.match(table('oms/exception').find(x=>x.type==='deadline_risk')?.result,/已超过仓内截止.*已协调/)
  }finally{Date.now=now}
})
