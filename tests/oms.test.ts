import {test,beforeEach} from 'node:test'
import assert from 'node:assert/strict'
import {dispatch,resetDatabase,snapshot} from '../src/mock/engine.ts'
import {initializeOms} from '../src/mock/oms.ts'
beforeEach(()=>resetDatabase())
const act=(action:string,id?:number,data:any={})=>dispatch({url:`/oms/order/${action}`,params:{id},data})
const order=(id:number)=>snapshot().tables['oms/order'].find(x=>x.id===id)!
const stock=(sku=1,warehouse=1)=>snapshot().tables['wms/inventory'].find(x=>x.skuId===sku&&x.warehouseId===warehouse)!.quantity
const ship=(id:number)=>dispatch({url:'/wms/shipment-order/complete',params:{id}})
async function allocate(id:number){return act('allocate',id,{warehouseId:1})}
async function finish(id:number){await act('pick',id);await act('verify',id);await ship(order(id).taskId)}

test('创建、审核、库存校验、下发、拣货复核和出库完成形成同一条业务链',async()=>{
  const initial=stock();const created=await act('create',undefined,{channel:'企业采购',customerId:101,items:[{skuId:1,quantity:4,price:20}]})
  assert.equal(created.status,'pending_review');await act('review',created.id)
  const checked=await act('check-stock',created.id,{warehouseId:1});assert.equal(checked[0].sufficient,true)
  await allocate(created.id);assert.equal(stock(),initial)
  const taskId=order(created.id).taskId;assert.equal(snapshot().tables['wms/shipment-order'].find(x=>x.id===taskId)?.omsOrderId,created.id)
  await assert.rejects(ship(taskId),/拣货和复核/)
  await finish(created.id);assert.equal(stock(),initial-4);assert.equal(order(created.id).status,'completed')
  const erp=snapshot().tables['erp/sale-order'].find(x=>x.id===order(created.id).erpOrderId)!
  assert.equal(erp.outCount,4);await assert.rejects(ship(taskId),/草稿/)
})
test('未审核订单不能分配；审核和任务下发不能重复',async()=>{
  await assert.rejects(allocate(8001),/审核/);await act('review',8001);await assert.rejects(act('review',8001),/待审核/)
  await allocate(8001);const count=snapshot().tables['wms/shipment-order'].length
  await assert.rejects(allocate(8001));assert.equal(snapshot().tables['wms/shipment-order'].length,count)
})
test('缺货生成异常且不创建仓储任务，不扣减库存',async()=>{
  await act('review',8005)
  const o=order(8005),copy={...snapshot()};const created=await act('create',undefined,{channel:'线下分销',customerId:101,items:[{skuId:1,quantity:9999,price:20}]})
  await act('review',created.id);const initial=stock(),taskCount=snapshot().tables['wms/shipment-order'].length
  const result=await allocate(created.id);assert.equal(result.ok,false);assert.equal(order(created.id).status,'exception')
  assert.equal(stock(),initial);assert.equal(snapshot().tables['wms/shipment-order'].length,taskCount)
  assert.ok(snapshot().tables['oms/exception'].some(x=>x.orderId===created.id&&x.type==='stock_shortage'))
})
test('库存占用参与检查，其他仓储单据不能消耗已占用数量',async()=>{
  const available=stock(2);const created=await act('create',undefined,{channel:'企业采购',customerId:101,items:[{skuId:2,quantity:available-8,price:24}]})
  await act('review',created.id);await allocate(created.id)
  const check=await act('check-stock',8002,{warehouseId:1});assert.equal(check[0].available,0)
  const legacy=await dispatch({url:'/wms/shipment-order/create',data:{no:'CK-RESERVATION',type:201,status:0,merchantId:101,warehouseId:1,details:[{skuId:2,itemId:2,quantity:1,price:24}]}})
  await assert.rejects(ship(legacy),/占用/)
})
test('取消已下发订单会作废任务、释放占用并阻止出库和再次审核',async()=>{
  await allocate(8002);const taskId=order(8002).taskId;await act('cancel',8002,{note:'客户取消采购'})
  assert.equal(order(8002).status,'cancelled');assert.equal(snapshot().tables['wms/shipment-order'].find(x=>x.id===taskId)?.status,5)
  await assert.rejects(ship(taskId));await assert.rejects(act('pick',8002));await assert.rejects(act('review',8002))
})
test('拦截立即暂停出库，人工恢复后才可继续作业',async()=>{
  await act('intercept',8004,{note:'客户申请修改收货要求'});const taskId=order(8004).taskId
  await assert.rejects(act('pick',8004));await assert.rejects(ship(taskId))
  const record=snapshot().tables['oms/exception'].find(x=>x.orderId===8004&&x.type==='intercept')!
  await act('resolve',8004,{exceptionId:record.id,resolution:'continue',note:'已核对，按原订单发货'})
  assert.equal(order(8004).status,'fulfilling');await finish(8004);assert.equal(order(8004).status,'completed')
})
test('现场差异记录、处理结果与重新分配可追踪',async()=>{
  await allocate(8002);const oldTask=order(8002).taskId
  await act('report-difference',8002,{note:'现场待核实三件商品的存放位置'})
  const record=snapshot().tables['oms/exception'].find(x=>x.orderId===8002&&x.type==='stock_difference')!
  await assert.rejects(act('verify',8002));await act('resolve',8002,{exceptionId:record.id,resolution:'retry',note:'暂停原仓任务，改由华南仓履约'})
  assert.equal(snapshot().tables['wms/shipment-order'].find(x=>x.id===oldTask)?.status,5)
  await act('allocate',8002,{warehouseId:2});assert.equal(order(8002).warehouseId,2);await finish(8002)
  assert.equal(snapshot().tables['oms/exception'].find(x=>x.id===record.id)?.result,'暂停原仓任务，改由华南仓履约')
})
test('超时检查依据截止时间，并且不会重复创建同一未关闭异常',async()=>{
  assert.equal((await act('scan-timeout')).count,1);assert.equal(order(8004).status,'exception')
  assert.equal((await act('scan-timeout')).count,0)
  assert.equal(snapshot().tables['oms/exception'].filter(x=>x.orderId===8004&&x.type==='timeout').length,1)
})
test('已完成订单不可取消或拦截，作业步骤不可跳过',async()=>{
  await allocate(8002);await assert.rejects(act('verify',8002),/步骤/);await finish(8002)
  await assert.rejects(act('cancel',8002,{note:'取消'}));await assert.rejects(act('intercept',8002,{note:'拦截'}))
})
test('异常处理需要结果说明；未解决缺货不可伪装为条件恢复',async()=>{
  const record=snapshot().tables['oms/exception'].find(x=>x.orderId===8003)!
  await assert.rejects(act('resolve',8003,{exceptionId:record.id,resolution:'continue',note:''}),/处理结果/)
  await assert.rejects(act('resolve',8003,{exceptionId:record.id,resolution:'continue',note:'尝试继续'}),/库存仍不足/)
  await act('resolve',8003,{exceptionId:record.id,resolution:'cancel',note:'与客户确认后取消'})
  assert.equal(order(8003).status,'cancelled');assert.equal(snapshot().tables['oms/exception'].find(x=>x.id===record.id)?.status,'resolved')
})
test('旧数据缺少原WMS任务时能补充OMS，且不覆盖已有数量',()=>{
  const db=snapshot();delete db.tables['oms/order'];delete db.tables['oms/exception'];db.tables['wms/shipment-order']=db.tables['wms/shipment-order'].filter(x=>x.id!==5002)
  const quantity=db.tables['wms/inventory'][0].quantity;initializeOms(db);assert.equal(db.tables['oms/order'].length,12);assert.equal(db.tables['wms/inventory'][0].quantity,quantity)
})
test('订单和任务在重新加载本地存储后恢复',async()=>{
  const map=new Map<string,string>();globalThis.localStorage={getItem:(k:string)=>map.get(k)||null,setItem:(k:string,v:string)=>map.set(k,v)} as any
  try{resetDatabase();await allocate(8002);await act('pick',8002);const resumed=await import('../src/mock/engine.ts?storage-reload');const db=resumed.snapshot();assert.equal(db.tables['oms/order'].find(x=>x.id===8002)?.status,'fulfilling');assert.equal(db.tables['wms/shipment-order'].find(x=>x.omsOrderId===8002)?.omsStage,'picked')}finally{delete globalThis.localStorage}
})
