import {readyLegacyPlatforms} from './platform-fixtures.ts'
import {test,beforeEach} from 'node:test'
import assert from 'node:assert/strict'
import {dispatch,resetDatabase,snapshot} from '../src/mock/engine.ts'
import {initializeChannels} from '../src/mock/channels.ts'
import {STORAGE_KEY} from '../src/mock/seed.ts'
const channel=(action:string,id?:number,data:any={})=>dispatch({url:`/oms/channel/${action}`,params:{id},data})
const act=(action:string,id?:number,data:any={})=>dispatch({url:`/oms/order/${action}`,params:{id},data})
const db=()=>snapshot(),orders=()=>db().tables['oms/order']
const getOrder=(id:number)=>orders().find(x=>x.id===id)!
const getSource=(id:number)=>db().tables['oms/platform-order'].find(x=>x.id===id)!
const firstSource=(shopId=9101)=>db().tables['oms/platform-order'].find(x=>x.shopId===shopId)!
const edit=(id:number,patch:any)=>channel('source-update',id,{...getSource(id),...patch})
const ship=(id:number)=>dispatch({url:'/wms/shipment-order/complete',params:{id}})
async function finish(id:number){await act('pick',id);await act('verify',id);await ship(getOrder(id).taskId)}
const stock=(sku=1,warehouse=1)=>db().tables['wms/inventory'].find(x=>x.skuId===sku&&x.warehouseId===warehouse)!.quantity
async function erpCreate(extra:any={}){
 return dispatch({url:'/erp/sale-order/create',data:{customerId:101,accountId:1,orderTime:Date.now(),totalCount:3,totalPrice:55,totalProductPrice:60,discountPrice:5,discountPercent:8.33,items:[{productId:1,productPrice:20,productUnitId:1,count:3,totalPrice:60,totalProductPrice:60,taxPrice:0,taxPercent:0}],...extra}})
}
beforeEach(async()=>{resetDatabase();await readyLegacyPlatforms()})

test('渠道迁移保留原OMS/库存和操作状态，重复迁移不重复增加店铺或来源单',()=>{
 const original=db();for(const key of ['oms/shop','oms/platform-order','oms/source-map','oms/sync-log'])delete original.tables[key]
 original.tables['oms/order'][0].remark='保留旧备注';original.tables['wms/inventory'][0].quantity=37
 const expected=original.tables['oms/order'].map(x=>[x.id,x.status,x.totalPrice]);initializeChannels(original);initializeChannels(original)
 assert.deepEqual(original.tables['oms/order'].map(x=>[x.id,x.status,x.totalPrice]),expected)
 assert.equal(original.tables['oms/order'][0].remark,'保留旧备注');assert.equal(original.tables['wms/inventory'][0].quantity,37)
 assert.equal(original.tables['oms/shop'].length,4);assert.equal(original.tables['oms/platform-order'].length,20)
})
test('新增店铺需接入；停用及解除后不能同步；重连沿用原来源池与编号',async()=>{
 const shop=await channel('shop-create',undefined,{platform:'taobao',name:'华东生活馆',code:'EAST-LIFE'})
 await assert.rejects(channel('sync',shop.id),/未接入|停用/)
 await channel('authorize',shop.id);assert.equal((await channel('sync',shop.id)).created,2)
 await channel('disable',shop.id);await assert.rejects(channel('sync',shop.id))
 await channel('enable',shop.id);await channel('unbind',shop.id);await assert.rejects(channel('sync',shop.id))
 await channel('authorize',shop.id);assert.equal((await channel('sync',shop.id)).created,0)
 await assert.rejects(channel('shop-create',undefined,{platform:'taobao',name:'重名店',code:'EAST-LIFE'}),/已存在/)
 assert.equal(db().tables['oms/platform-order'].filter(x=>x.shopId===shop.id).length,5)
})
test('独立平台来源池只写入符合规则订单，重复同步不重复创建，失败不污染成功记录',async()=>{
 const first=await channel('sync',9101);assert.deepEqual([first.created,first.updated,first.skipped,first.failed],[2,0,2,1])
 assert.equal(orders().length,14);assert.equal(db().tables['erp/sale-order'].length,14)
 const repeat=await channel('sync',9101);assert.deepEqual([repeat.created,repeat.updated,repeat.skipped,repeat.failed],[0,0,4,1])
 assert.equal(db().tables['oms/source-map'].length,2);assert.equal(orders().filter(x=>x.sourceType==='platform').length,2)
})
test('四个平台各自同步，来源映射按平台/店铺/单号区分',async()=>{
 for(const id of [9101,9102,9103,9104])assert.equal((await channel('sync',id)).created,2)
 assert.equal(orders().filter(x=>x.sourceType==='platform').length,8)
 assert.equal(new Set(db().tables['oms/source-map'].map(x=>x.key)).size,8)
})
test('To C：新店铺接入→同步→审核只生成一次ERP→分仓→WMS出库反馈',async()=>{
 const shop=await channel('shop-create',undefined,{platform:'taobao',name:'江南日用店',code:'JIANGNAN'})
 await channel('authorize',shop.id);const log=await channel('sync',shop.id),id=log.details.find((x:any)=>x.status==='created').omsOrderId
 const source=firstSource(shop.id),initial=stock(),erpCount=db().tables['erp/sale-order'].length
 assert.equal(getOrder(id).sourceBusinessNo,source.no);assert.equal(getOrder(id).reviewStatus,'pending')
 await act('review',id);assert.equal(db().tables['erp/sale-order'].length,erpCount+1)
 await assert.rejects(act('review',id));await channel('sync',shop.id);assert.equal(db().tables['erp/sale-order'].length,erpCount+1)
 await act('allocate',id,{warehouseId:1});await finish(id)
 assert.equal(getOrder(id).status,'completed');assert.equal(stock(),initial-source.items[0].quantity)
 assert.equal(db().tables['erp/sale-order'].find(x=>x.id===getOrder(id).erpOrderId)?.outCount,source.items[0].quantity)
})
test('未支付可配置接入待支付池；支付变更同步后才允许审核和履约',async()=>{
 await channel('configure',9101,{importUnpaid:true,importCancelled:false,autoSyncEnabled:true,intervalMinutes:15})
 assert.equal(db().tables['oms/sync-log'].length,0)
 const log=await channel('sync',9101),source=db().tables['oms/platform-order'].find(x=>x.shopId===9101&&x.paymentStatus==='unpaid')!
 const id=getSource(source.id).omsOrderId;assert.equal(getOrder(id).status,'pending_payment')
 await assert.rejects(act('review',id),/支付/);await assert.rejects(act('allocate',id,{warehouseId:1}))
 await edit(source.id,{paymentStatus:'paid'});assert.equal((await channel('sync',9101)).updated,1)
 assert.equal(getOrder(id).status,'pending_review');await act('review',id);await act('allocate',id,{warehouseId:1});await finish(id)
 assert.equal(getOrder(id).status,'completed');assert.equal(log.created,3)
})
test('取消来源订单即使配置接收也只能以取消状态留存',async()=>{
 await channel('configure',9101,{importCancelled:true,intervalMinutes:15})
 await channel('sync',9101);const source=db().tables['oms/platform-order'].find(x=>x.shopId===9101&&x.orderStatus==='cancelled')!
 assert.equal(getOrder(source.omsOrderId).status,'cancelled');await assert.rejects(act('review',source.omsOrderId));await assert.rejects(act('allocate',source.omsOrderId,{warehouseId:1}))
})
test('同步更新地址与支付信息，不重复建单并保持来源单号',async()=>{
 await channel('sync',9101);const source=firstSource(),id=source.omsOrderId
 await edit(source.id,{recipient:'许禾',address:{...source.address,detail:'文景路28号'}})
 const result=await channel('sync',9101);assert.equal(result.updated,1);assert.equal(result.created,0)
 assert.equal(getOrder(id).recipient,'许禾');assert.equal(getOrder(id).sourceBusinessNo,source.no);assert.equal(getOrder(id).address.detail,'文景路28号')
})
test('SKU失败可维护店铺映射后重试，仅重试失败单，已有订单不重复',async()=>{
 const log=await channel('sync',9101),failed=log.details.find((x:any)=>x.status==='failed'),source=getSource(failed.sourceOrderId)
 await dispatch({url:'/oms/channel/sku-mapping-save',data:{shopId:9101,externalSkuId:source.items[0].skuCode,skuId:5,enabled:true}})
 const retry=await channel('retry',log.id);assert.equal(retry.created,1);assert.equal(retry.failed,0);assert.equal(retry.details.length,1);assert.equal(retry.retryOf,log.id)
 assert.equal((await channel('retry',log.id)).created,0);assert.equal(orders().filter(x=>x.sourceType==='platform').length,3)
})
test('来源取消可终止执行中的WMS任务，取消后不能拣货或出库',async()=>{
 await channel('sync',9101);const source=firstSource(),id=source.omsOrderId
 await act('review',id);await act('allocate',id,{warehouseId:1});const taskId=getOrder(id).taskId,initial=stock()
 await edit(source.id,{orderStatus:'cancelled'});await assert.rejects(act('pick',id),/取消/)
 assert.equal((await channel('sync',9101)).updated,1);assert.equal(getOrder(id).status,'cancelled')
 assert.equal(db().tables['wms/shipment-order'].find(x=>x.id===taskId)?.status,5)
 await assert.rejects(ship(taskId));assert.equal(stock(),initial)
})
test('来源退款先阻止仓储执行，同步后拦截；未恢复支付时异常不能恢复',async()=>{
 await channel('sync',9101);const source=firstSource(),id=source.omsOrderId
 await act('review',id);await act('allocate',id,{warehouseId:1});await edit(source.id,{paymentStatus:'refunded'})
 await assert.rejects(act('pick',id));await channel('sync',9101);assert.equal(getOrder(id).status,'intercepted')
 const exception=db().tables['oms/exception'].find(x=>x.orderId===id)!
 await assert.rejects(act('resolve',id,{exceptionId:exception.id,resolution:'retry',note:'重新分配'}))
 await assert.rejects(act('resolve',id,{exceptionId:exception.id,resolution:'continue',note:'尝试继续'}))
 await edit(source.id,{paymentStatus:'paid'});await channel('sync',9101);await act('resolve',id,{exceptionId:exception.id,resolution:'continue',note:'支付已核实'})
 await finish(id);assert.equal(getOrder(id).status,'completed')
})
test('已审核后的商品金额变更记录失败且保留原履约明细，不能绕过直接分仓',async()=>{
 await channel('sync',9101);const source=firstSource(),id=source.omsOrderId;await act('review',id)
 const before=getOrder(id);await edit(source.id,{items:source.items.map((x:any)=>({...x,quantity:x.quantity+1}))})
 const log=await channel('sync',9101);assert.equal(log.failed,2);assert.deepEqual(getOrder(id).items,before.items);assert.equal(getOrder(id).totalPrice,before.totalPrice)
 await assert.rejects(act('allocate',id,{warehouseId:1}),/已变更/)
})
test('出库完成后的来源取消不能伪造回滚库存或恢复履约',async()=>{
 await channel('sync',9101);const source=firstSource(),id=source.omsOrderId;await act('review',id);await act('allocate',id,{warehouseId:1});await finish(id)
 const quantity=stock();await edit(source.id,{orderStatus:'cancelled'});const log=await channel('sync',9101)
 assert.match(log.details.find((x:any)=>x.sourceOrderId===source.id).reason,/售后/);assert.equal(getOrder(id).status,'completed');assert.equal(stock(),quantity)
})
test('To B：ERP创建审核→OMS接入复用原单→WMS出库，保留客户商品数量和优惠后金额',async()=>{
 const id=await erpCreate(),initial=stock(),erpCount=db().tables['erp/sale-order'].length
 assert.equal((await channel('erp-import',undefined,{ids:[id]})).failed,1)
 await dispatch({url:'/erp/sale-order/update-status',params:{id,status:20}})
 const result=await channel('erp-import',undefined,{ids:[id]}),omsId=result.details[0].omsOrderId,order=getOrder(omsId)
 assert.equal(order.erpOrderId,id);assert.equal(order.sourceType,'erp');assert.equal(order.customerId,101);assert.equal(order.totalQuantity,3);assert.equal(order.totalPrice,55);assert.equal(order.reviewStatus,'approved')
 assert.equal((await channel('erp-import',undefined,{ids:[id]})).skipped,1);assert.equal(db().tables['erp/sale-order'].length,erpCount)
 await act('allocate',omsId,{warehouseId:1});await finish(omsId);assert.equal(stock(),initial-3);assert.equal(getOrder(omsId).status,'completed')
 assert.equal(db().tables['erp/sale-order'].find(x=>x.id===id)?.outCount,3);assert.equal(db().tables['erp/sale-order'].length,erpCount)
})
test('ERP接入排除原有活动WMS单、未审核及部分出库，人工OMS产生的ERP不能循环接单',async()=>{
 const result=await channel('erp-import',undefined,{ids:[2001,2004,2002]});assert.equal(result.failed,2);assert.equal(result.skipped,1)
 await act('review',8001);const erpId=getOrder(8001).erpOrderId;assert.equal((await channel('erp-import',undefined,{ids:[erpId]})).skipped,1)
 const id=await erpCreate();await dispatch({url:'/erp/sale-order/update-status',params:{id,status:20}})
 const shipment=await dispatch({url:'/wms/shipment-order/create',data:{type:201,warehouseId:1,merchantId:101,bizOrderNo:db().tables['erp/sale-order'].find(x=>x.id===id)?.no,details:[{skuId:1,itemId:1,quantity:1,price:20}]}})
 await ship(shipment);assert.match((await channel('erp-import',undefined,{ids:[id]})).details[0].reason,/已有出库/)
})
test('ERP单接入后禁止非OMS任务绕过履约，重复及跳步保护仍有效',async()=>{
 const id=await erpCreate();await dispatch({url:'/erp/sale-order/update-status',params:{id,status:20}})
 const log=await channel('erp-import',undefined,{ids:[id]}),omsId=log.details[0].omsOrderId
 const ordinary=await dispatch({url:'/wms/shipment-order/create',data:{type:201,warehouseId:1,merchantId:101,bizOrderNo:getOrder(omsId).sourceBusinessNo,details:[{skuId:1,itemId:1,quantity:3,price:20}]}})
 await assert.rejects(ship(ordinary),/交由OMS/)
 await act('allocate',omsId,{warehouseId:1});await assert.rejects(ship(getOrder(omsId).taskId),/拣货和复核/)
 await act('intercept',omsId,{note:'核对收货信息'});await assert.rejects(act('pick',omsId));await act('cancel',omsId,{note:'客户取消'})
 await assert.rejects(ship(getOrder(omsId).taskId))
})
test('新增店铺规则、日志、来源映射和任务在本地存储重载后保持关联',async()=>{
 const store=new Map<string,string>();Object.defineProperty(globalThis,'localStorage',{value:{getItem:(k:string)=>store.get(k)||null,setItem:(k:string,v:string)=>store.set(k,v)},configurable:true})
 try{
  resetDatabase();await channel('configure',9101,{autoSyncEnabled:true,intervalMinutes:30});await channel('sync',9101)
  const id=firstSource().omsOrderId;await act('review',id);await act('allocate',id,{warehouseId:1});await act('pick',id)
  const reloaded=await import('../src/mock/engine.ts?channels-reload'),restored=reloaded.snapshot()
  assert.equal(restored.tables['oms/shop'][0].rules.intervalMinutes,30);assert.equal(restored.tables['oms/source-map'].length,2);assert.equal(restored.tables['oms/sync-log'].length,1)
  assert.equal(restored.tables['wms/shipment-order'].find(x=>x.omsOrderId===id)?.omsStage,'picked');assert.ok(store.get(STORAGE_KEY))
 }finally{delete (globalThis as any).localStorage}
})
