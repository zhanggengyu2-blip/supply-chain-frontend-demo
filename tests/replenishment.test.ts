import {test,beforeEach} from 'node:test'
import assert from 'node:assert/strict'
import {snapshot,resetDatabase,dispatch} from '../src/mock/engine.ts'
import {analyze,salesHistory,aging,projectStock,purchaseSupply,transfers} from '../src/mock/replenishment-analysis.ts'
import {policyFor,plus,localDay} from '../src/mock/replenishment-data.ts'
import {latestReports} from '../src/mock/procurement-forecast.ts'
import {handleComposition,BOM,BUNDLE} from '../src/mock/composition.ts'

beforeEach(resetDatabase)
const write=(action:string,data:any)=>dispatch({url:'/plan/'+action,data})
const today=()=>localDay()
const analysis=()=>analyze(snapshot(),1,1)
async function purchase(q=1000){
 const id=await dispatch({url:'/erp/purchase-order/create',data:{supplierId:1,orderTime:Date.now(),totalCount:q,items:[{productId:1,count:q,productPrice:12,warehouseId:1}]}})
 await dispatch({url:'/erp/purchase-order/update-status',params:{id,status:20}})
 return snapshot().tables['erp/purchase-order'].find(p=>p.id===id)!
}
async function receipt(po:any,q:number,arrived=q){
 const id=await dispatch({url:'/erp/purchase-in/create',data:{orderId:po.id,supplierId:1,totalCount:q,inTime:Date.now(),items:[{productId:1,warehouseId:1,orderItemId:po.items[0].id,count:q,arrived,productPrice:12}]}})
 const wm=snapshot().tables['wms/receipt-order'].find(r=>r.erpPurchaseInId===id)!
 await dispatch({url:'/wms/receipt-order/complete',params:{id:wm.id}})
 return wm.id
}
test('三期等长销量、近期窗口、零需求和新商品的区分',()=>{
 const d=snapshot(),cut='2026-05-30', from=plus(cut,-89)
 d.tables['oms/order']=[]
 const r={skuId:1,warehouseId:1,start:from,bands:[100,90,80].map((perDay,i)=>({from:plus(cut,-29-i*30),to:plus(cut,-i*30),perDay}))}
 d.tables['plan/archive']=[r]
 const s=salesHistory(d,1,1,cut)
 assert.deepEqual(s.periods.map(p=>p.qty),[3000,2700,2400]);assert.equal(s.forecast,2790);assert.equal(s.daily,93);assert.equal(s.weekly.qty,700)
 assert.equal(s.month.from,'2026-04-01');assert.equal(s.yoy,null)
 assert.equal(salesHistory(d,2,1,cut).daily,null)
 r.bands.forEach(b=>b.perDay=0);assert.equal(salesHistory(d,1,1,cut).daily,0)
})
test('共享策略优先级、补货偏晚、MOQ 及跨仓富余',async()=>{
 const a=analysis();assert.ok(a.late);assert.ok(a.daysCover!<a.policy.lead)
 const donor=transfers(snapshot(),1,1,today()).find(x=>x.warehouseId===2)!
 assert.ok(donor.candidate>0&&donor.candidate<=donor.surplus!)
 await write('defaults',{lead:10,buffer:4,review:7})
 const company=analysis();assert.equal(company.safety,company.sales.daily!*4)
 await write('vendor',{supplierId:1,lead:9});await write('relation',{supplierId:1,skuId:1,lead:6,moq:30,multiple:24})
 await write('policy',{skuId:1,supplierId:1,buffer:5,strategy:'reorder',target:300})
 await write('defaults',{lead:10,buffer:7,review:7})
 const b=analysis();assert.equal(b.policy.lead,6);assert.equal(b.policy.buffer,5);assert.equal(b.safety,b.sales.daily!*5)
 assert.equal(b.rop,Number((b.sales.daily!*11).toFixed(6)));assert.equal(b.quantity!%24,0)
 assert.equal(policyFor(snapshot(),2).buffer,7)

})
test('采购日期延期：首缺17日变12日，延期批仍在14日加入',()=>{
 const arrivals=[{warehouseId:1,date:'2026-12-06',quantity:300},{warehouseId:1,date:'2026-12-12',quantity:500}]
 const first=()=>projectStock('2026-12-01',800,100,arrivals)
 assert.equal(first().find(r=>r.short>0)?.date,'2026-12-17')
 arrivals[1].date='2026-12-14';assert.equal(first().find(r=>r.short>0)?.date,'2026-12-12');assert.equal(first()[13].incoming,500)
})
test('真实采购订单交期变更触发重算，过期和无排期不计为及时到货',async()=>{
 const po=await purchase(100),line=po.items[0], b=line.batches[0]
 const set=(latest:string)=>write('schedule',{poId:po.id,lineId:line.id,batches:[{...b,latest}]})
 await set(plus(today(),2));const ontime=analysis()
 await set(plus(today(),8));const delayed=analysis()
 assert.ok(delayed.firstShort!<ontime.firstShort!);assert.equal(delayed.series[7].incoming,100)
 await set('');assert.equal(analysis().due,0);assert.ok(analysis().risks.includes('交期待确认'))
 const saved=snapshot().tables['erp/purchase-order'].find(p=>p.id===po.id)!.items[0].batches[0]
 assert.equal(saved.initial,b.initial);assert.equal(saved.history.length,3)
})
test('PO1000 分两次合格入库，ERP/WMS 同源，拒绝超量与重复确认',async()=>{
 const po=await purchase(),base=analysis().stock.physical
 const remain=()=>purchaseSupply(snapshot(),1,1).filter(r=>r.poId===po.id).reduce((s,b)=>s+b.quantity,0)
 assert.equal(remain(),1000)
 const id=await receipt(po,400,410);assert.equal(analysis().stock.physical,base+400);assert.equal(remain(),600)
 await assert.rejects(dispatch({url:'/wms/receipt-order/complete',params:{id}}));assert.equal(analysis().stock.physical,base+400)
 await assert.rejects(receipt(po,601));assert.equal(remain(),600)
 await receipt(po,600);assert.equal(remain(),0);assert.equal(analysis().stock.physical,base+1000)
 const d=snapshot();assert.equal(d.tables['erp/purchase-in'].filter(r=>r.orderId===po.id&&r.actualAt).length,2)
 assert.equal(d.tables['erp/purchase-order'].find(r=>r.id===po.id)!.items[0].batches[0].receipts.length,2)
})
test('分批计划不能跨仓核销，关闭数量不可继续入库',async()=>{
 const po=await purchase(50), line=po.items[0]
 await write('schedule',{poId:po.id,lineId:line.id,batches:[{...line.batches[0],warehouseId:2,closed:10}]})
 await assert.rejects(receipt(po,1),/本仓/);assert.equal(purchaseSupply(snapshot(),1,2).find(r=>r.poId===po.id)?.quantity,40)
})
test('销量下降及剩余批次 FIFO，移库保留原年龄',async()=>{
 assert.ok(analyze(snapshot(),2,1).risks.includes('积压风险'))
 const d=snapshot(), cut='2026-12-01'
 d.tables['wms/inventory-history']=[{id:1,orderNo:'A',orderType:1,skuId:1,warehouseId:1,quantity:100,price:8,createTime:Date.parse(plus(cut,-85)+'T12:00:00')},{id:2,orderNo:'B',orderType:1,skuId:1,warehouseId:1,quantity:200,price:9,createTime:Date.parse(plus(cut,-55)+'T12:00:00')},{id:3,orderType:2,skuId:1,warehouseId:1,quantity:-80,createTime:Date.parse(plus(cut,-4)+'T12:00:00')}]
 d.tables['wms/inventory']=[{skuId:1,warehouseId:1,quantity:220}]
 const age=aging(d,1,1,cut);assert.deepEqual(age.lots.map(b=>b.quantity),[20,200]);assert.equal(age.max,85);assert.equal(age.average,(20*85+200*55)/220);assert.equal(age.amount,1960)
 await dispatch({url:'/wms/movement-order/complete',params:{id:6001}})
 const dst=aging(snapshot(),1,2);assert.ok(dst.lots.some(l=>l.no==='RK-INIT-001'&&l.quantity===5));assert.equal(dst.complete,true)
})
test('采购预测对重复选择去重，保留历史报告，独立 PR/OA 不进入供给',async()=>{
 const count=()=>snapshot().tables['erp/purchase-order'].length, poCount=count()
 const productWithoutHistory=snapshot().tables['erp/product'].find(row=>row.skuCode==='PC001')!
 const result=await write('forecast',{skus:[1,1,productWithoutHistory.id],warehouses:[1]})
 assert.equal(result.count,1)
 assert.equal(result.issues.length,1)
 assert.equal(latestReports(snapshot()).length,1);assert.equal(snapshot().tables['plan/session'][0].issues.length,1)
 const original=snapshot().tables['plan/report'][0], before=analysis()
 assert.equal(snapshot().tables['plan/request'].length,0)
 const pr=await write('request',{skuId:1,quantity:500,need:today(),purpose:'备货'})
 await write('submit',{id:pr})
 await write('oa',{id:pr,result:'通过',quantity:450,note:'减少50件'})
 await write('oa',{id:pr,result:'通过',quantity:440,note:'确认'})
 assert.deepEqual(snapshot().tables['plan/request'][0].history.map(h=>h.quantity),[500,450,440]);assert.deepEqual(analysis(),before)
 await write('defaults',{lead:20,buffer:5,review:7})
 await write('forecast',{skus:[1],warehouses:[1]})
 assert.equal(latestReports(snapshot()).length,1);assert.equal(snapshot().tables['plan/report'].length,2);assert.deepEqual(snapshot().tables['plan/report'][1],original);assert.equal(count(),poCount)
 assert.equal(snapshot().tables['plan/request'].length,1)
})
test('原有组合、BOM 与采购预测引用同一商品，分析不消耗组件库存',async()=>{
 const d=snapshot(), stock=JSON.stringify(d.tables['wms/inventory'])
 assert.ok(handleComposition(d,BOM,'list',{},{}).length>=2)
 assert.ok(handleComposition(d,BUNDLE,'list',{},{}).length>=1)
 const pc=d.tables['erp/product'].find(r=>r.skuCode==='PC001')!
 const result=await write('forecast',{skus:[pc.id],warehouses:[1]})
 assert.equal(result.count,0)
 assert.equal(snapshot().tables['plan/session'][0].issues.length,1)
 assert.equal(JSON.stringify(snapshot().tables['wms/inventory']),stock)
})


test('原采购表单毫秒字符串日期及 WMS 独立收货回写 ERP',async()=>{
 const time=Date.now(),id=await dispatch({url:'/erp/purchase-order/create',data:{supplierId:1,orderTime:String(time),totalCount:10,items:[{productId:1,count:10,productPrice:12,warehouseId:1}]}})
 await dispatch({url:'/erp/purchase-order/update-status',params:{id,status:20}})
 const po=snapshot().tables['erp/purchase-order'].find(r=>r.id===id)!
 assert.equal(po.items[0].batches[0].initial,plus(localDay(time),12))
 const wm=await dispatch({url:'/wms/receipt-order/create',data:{type:101,warehouseId:1,merchantId:1,bizOrderNo:po.no,details:[{skuId:1,quantity:3,price:12}]}})
 await dispatch({url:'/wms/receipt-order/complete',params:{id:wm}})
 const pi=snapshot().tables['erp/purchase-in'].find(r=>r.wmsOrderId===wm)!
 assert.equal(pi.status,20);assert.equal(pi.items[0].orderItemId,po.items[0].id);assert.equal(pi.totalCount,3)
 await assert.rejects(dispatch({url:'/erp/purchase-in/update-status',params:{id:pi.id,status:20}}))
})
test('既有需求仅计算未覆盖量，已完成 WMS 出库不因回传异常再扣需求',()=>{
 const d=snapshot();d.tables['oms/order']=[{id:55,status:'approved',warehouseId:1,createTime:Date.now(),items:[{skuId:1,quantity:9}]}]
 assert.equal(analyze(d,1,1).series[0].committed,9)
 d.tables['oms/order'][0].taskId=56
 const task={id:56,omsOrderId:55,warehouseId:1,status:0,details:[{skuId:1,quantity:9}]}
 d.tables['wms/shipment-order']=[task]
 assert.equal(analyze(d,1,1).onOrder,0)
 task.status=4;d.tables['oms/order'][0].status='exception'
 assert.equal(analyze(d,1,1).onOrder,0)
})
