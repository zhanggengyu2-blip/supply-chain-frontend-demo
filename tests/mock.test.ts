import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { dispatch, resetDatabase, snapshot } from '../src/mock/engine.ts'
beforeEach(()=>resetDatabase())
const get=(url:string,params:any={})=>dispatch({url,params})
const count=(db:any,w=1,p=1)=>db.tables['wms/inventory'].find((x:any)=>x.warehouseId===w&&x.skuId===p).quantity
test('分页、名称筛选和精确 ID 筛选',async()=>{
  const catalog=snapshot().tables['erp/product']
  const page=await get('/erp/product/page',{pageNo:2,pageSize:10})
  assert.equal(page.total,catalog.length)
  assert.equal(page.list.length,Math.min(10,Math.max(0,catalog.length-10)))
  assert.equal((await get('/erp/product/page',{name:'保温杯'})).total,1)
  assert.equal((await get('/erp/stock/page',{productId:1})).total,3)
})
test('WMS 入库只执行一次，并关联 ERP 采购订单、入库单、库存流水',async()=>{
  const before=snapshot();await get('/wms/receipt-order/complete?id=4010');const after=snapshot()
  assert.equal(count(after),count(before)+12)
  assert.equal(after.tables['erp/purchase-order'][0].inCount,12)
  assert.equal(after.tables['erp/purchase-in'][0].status,20)
  assert.equal(after.tables['wms/inventory-history'].length,before.tables['wms/inventory-history'].length+1)
  await assert.rejects(get('/wms/receipt-order/complete?id=4010'),/草稿/)
  assert.deepEqual(snapshot(),after)
})
test('ERP 入库审批与 WMS 共用同一次库存执行',async()=>{
  const before=count(snapshot());await get('/erp/purchase-in/update-status',{id:3001,status:20})
  assert.equal(count(snapshot()),before+12)
  await assert.rejects(get('/wms/receipt-order/complete?id=4010'))
  assert.equal(count(snapshot()),before+12)
})
test('出库扣减库存，回写对应销售订单',async()=>{
  const before=count(snapshot());await get('/wms/shipment-order/complete?id=5001')
  assert.equal(count(snapshot()),before-8)
  assert.equal(snapshot().tables['erp/sale-order'].find(x=>x.id===2001)!.outCount,14)
})
test('库存不足时所有单据和库存原子回滚',async()=>{
  const row=await get('/wms/shipment-order/get?id=5001');row.details[0].quantity=100000;row.bizOrderNo='UNLINKED-001'
  await dispatch({url:'/wms/shipment-order/update',data:row})
  const before=snapshot();await assert.rejects(get('/wms/shipment-order/complete?id=5001'),/库存不足/)
  assert.deepEqual(snapshot(),before)
})
test('移库维持总量，盘点按实盘差异调整',async()=>{
  const before=snapshot(),a=count(before),b=count(before,2)
  await get('/wms/movement-order/complete?id=6001')
  assert.equal(count(snapshot()),a-5);assert.equal(count(snapshot(),2),b+5)
  const prev=count(snapshot(),1,2);await get('/wms/check-order/complete?id=7001');assert.equal(count(snapshot(),1,2),prev-2)
})
test('已执行关联订单不可反审批，已完成仓储单据不可作废或删除',async()=>{
  await get('/wms/receipt-order/complete?id=4010')
  await assert.rejects(get('/erp/purchase-order/update-status',{id:1001,status:10}),/执行记录/)
  await assert.rejects(get('/wms/receipt-order/cancel?id=4010'),/草稿/)
  await assert.rejects(get('/wms/receipt-order/delete?id=4010'),/已完成/)
})
test('未知操作显式拒绝并保留数据',async()=>{
  const before=snapshot();await assert.rejects(get('/erp/product/unknown'),/暂未开放/);assert.deepEqual(snapshot(),before)
})
