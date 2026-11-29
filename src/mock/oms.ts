import type {Database,Row} from './seed.ts'
import {periodCode} from './presentation.ts'
import {assertSourceReady} from './order-origin.ts'
import {assertPhysicalSku, skuById, skuSnapshot} from './master-data.ts'
import {inventoryBuckets} from './fulfillment-stock.ts'
import {cancelDetailedFromSource, completeTiming, guardDetailedShipment, recordShipmentFact} from './fulfillment.ts'

export const ORDER_STATUS:Record<string,string>={pending_payment:'待支付',pending_review:'待审核',approved:'待履约',fulfilling:'履约中',exception:'异常待处理',intercepted:'已拦截',completed:'履约完成',cancelled:'已取消'}
export const EXCEPTION_TYPE:Record<string,string>={stock_shortage:'库存不足',stock_difference:'库存差异',timeout:'履约超时',intercept:'订单拦截',reroute:'分仓受阻',pick_short:'货位短拣',cancel_request:'截单协同',deadline_risk:'出库时效风险',review_difference:'复核差异',sync_failure:'出库回传异常'}
export const STAGES:Record<string,string>={released:'待拣货',picked:'待复核',verified:'待出库',shipped:'已出库',intercepted:'已暂停'}
const rows=(db:Database,key:string)=>db.tables[key]||[]
const find=(db:Database,key:string,id:any)=>{const matches=rows(db,key).filter(x=>x.id===Number(id));if(matches.length!==1)throw new Error('业务记录不存在或 ID 冲突，请核对关联。');return matches[0]}
export function recordOrderEvent(order:Row,text:string){order.history??=[];order.history.push({time:Date.now(),text,operator:'供应链管理员'});order.updateTime=Date.now()}
function erpOrder(db:Database,order:Row){
  if(order.erpOrderId)return find(db,'erp/sale-order',order.erpOrderId)
  const id=db.sequence++,items=order.items.map((x:Row)=>({id:db.sequence++,productId:x.skuId,productUnitId:skuById(db,x.skuId).unitId,skuSnapshot:x.skuSnapshot??skuSnapshot(db,x.skuId),productPrice:x.price,count:x.quantity,totalPrice:x.price*x.quantity,totalProductPrice:x.price*x.quantity,taxPrice:0,taxPercent:0,outCount:0,inCount:0,returnCount:0}))
  const erp={id,no:`SO-${periodCode()}-${id}`,customerId:order.customerId,accountId:1,saleUserId:1,status:20,orderTime:order.createTime,createTime:Date.now(),creator:'1',creatorName:'供应链管理员',items,totalCount:order.totalQuantity,totalPrice:order.totalPrice,totalProductPrice:order.totalPrice,outCount:0,inCount:0,returnCount:0,discountPrice:0,discountPercent:0,fileUrl:'',omsOrderId:order.id,remark:`来源订单：${order.no}`}
  db.tables['erp/sale-order'].unshift(erp);order.erpOrderId=id;return erp
}
function exception(db:Database,order:Row,type:string,note:string){
  let record=rows(db,'oms/exception').find(x=>x.orderId===order.id&&x.type===type&&x.status==='open')
  if(!record){record={id:db.sequence++,orderId:order.id,type,status:'open',note,createTime:Date.now(),result:''};db.tables['oms/exception'].unshift(record)}
  order.status=type==='intercept'?'intercepted':'exception'
  if(order.taskId){const task=find(db,'wms/shipment-order',order.taskId);task.omsBlocked=true}
  recordOrderEvent(order,`${EXCEPTION_TYPE[type]}：${note}`);return record
}
export function initializeOms(db:Database):Database {
  if(db.tables['oms/order'])return db
  db.tables['oms/order']=[];db.tables['oms/exception']=[]
  for(let i=0;i<12;i++){
    const sku=i===2?3:i===3?2:(i%6)+1,quantity=i===2?5000:i===3?8:i===1?3:5
    const product=find(db,'erp/product',sku)
    const order:Row={id:8001+i,no:`OMS-${periodCode()}-${String(i+1).padStart(3,'0')}`,channel:['线下分销','企业采购','直营网店'][i%3],customerId:i===3?102:101+i%3,items:[{skuId:sku,quantity,price:product.salePrice}],totalQuantity:quantity,totalPrice:quantity*product.salePrice,status:'pending_review',createTime:Date.now()-i*3600000,updateTime:Date.now(),remark:'按订单交期安排发货',history:[]}
    recordOrderEvent(order,'订单已接收')
    if(i===1||i===2){order.status='approved';erpOrder(db,order);recordOrderEvent(order,'订单审核通过')}
    if(i===2){order.warehouseId=1;exception(db,order,'stock_shortage','华东中心仓可用库存不足，请选择其他履约方案或取消订单。')}
    if(i===3){
      const erp=rows(db,'erp/sale-order').find(x=>x.id===2002),task=rows(db,'wms/shipment-order').find(x=>x.id===5002)
      if(!erp||!task){order.status='approved';erpOrder(db,order);db.tables['oms/order'].push(order);continue}
      order.items=erp.items.map((x:Row)=>({skuId:x.productId,quantity:x.count,price:x.productPrice}));order.totalQuantity=erp.totalCount;order.totalPrice=erp.totalPrice
      order.erpOrderId=erp.id;order.taskId=task.id;order.warehouseId=task.warehouseId;order.status='fulfilling';order.dueTime=Date.now()-3600000
      Object.assign(task,{omsOrderId:order.id,omsStage:task.status===4?'shipped':'released',omsBlocked:task.status===5});erp.omsOrderId=order.id
      if(task.status===4)order.status='completed';else if(task.status===5)order.status='cancelled'
      recordOrderEvent(order,'订单已审核并下发仓库，等待拣货')
    }
    db.tables['oms/order'].push(order)
  }
  return db
}
export function reservedQuantity(db:Database,warehouseId:number,skuId:number,excludeOrderId?:number):number {
  const stock=inventoryBuckets(db,warehouseId,skuId,excludeOrderId)
  return stock.reserved+stock.picked
}
export function availability(db:Database,order:Row,warehouseId:number){
  find(db,'erp/warehouse',warehouseId)
  const grouped=new Map<number,number>();for(const item of order.items){skuById(db,item.skuId);grouped.set(item.skuId,(grouped.get(item.skuId)||0)+Number(item.quantity))}
  return [...grouped].map(([skuId,required])=>{
    const stock=inventoryBuckets(db,warehouseId,skuId,order.id)
    return {...stock,skuId,required,available:Math.max(0,stock.available),sufficient:stock.available>=required}
  })
}
export function beforeOmsShipment(db:Database,task:Row){
  if(!task.omsOrderId)return
  const order=find(db,'oms/order',task.omsOrderId)
  guardDetailedShipment(db,order,task)
  assertSourceReady(db,order)
  if(order.status!=='fulfilling'||task.omsBlocked)throw new Error('关联订单已暂停或不处于履约中，禁止出库。')
  if(task.omsStage!=='verified')throw new Error('请先在作业处理中确认拣货和复核，再执行出库。')
}
export function afterOmsShipment(db:Database,task:Row){
  if(!task.omsOrderId)return
  const order=find(db,'oms/order',task.omsOrderId);if(recordShipmentFact(db,order,task))return;if(!task.work)completeTiming(db,order,Date.now());task.omsStage='shipped';order.status='completed';order.completedTime=Date.now();recordOrderEvent(order,`仓库出库完成：${task.no}`)
  for(const record of rows(db,'oms/exception').filter(x=>x.orderId===order.id&&x.status==='open'))Object.assign(record,{status:'resolved',result:'出库完成后关闭',resolvedTime:Date.now()})
}
function cancel(db:Database,order:Row,note:string){
  if(['completed','cancelled'].includes(order.status))throw new Error('已完成或已取消的订单不能再次取消。')
  if(!note.trim())throw new Error('请填写取消原因。')
  if(rows(db,'wms/shipment-order').find(x=>x.id===order.taskId)?.work||order.cancellation){
    cancelDetailedFromSource(db,order,note)
    return
  }
  if(order.taskId){const task=find(db,'wms/shipment-order',order.taskId);if(task.status===4)throw new Error('仓库已出库，不能取消订单。');task.status=5;task.omsBlocked=true}
  order.status='cancelled';order.cancelReason=note
  if(order.erpOrderId){const erp=find(db,'erp/sale-order',order.erpOrderId);erp.status=10;erp.omsCancelled=true;erp.remark=`关联OMS订单已取消：${note}`}
  for(const record of rows(db,'oms/exception').filter(x=>x.orderId===order.id&&x.status==='open'))Object.assign(record,{status:'resolved',result:`订单取消：${note}`,resolvedTime:Date.now()})
  recordOrderEvent(order,`订单取消：${note}`)
}
export function handleOms(db:Database,action:string,params:Row,data:Row):any {
  if(action==='create'){
    find(db,'erp/customer',data.customerId)
    if(!['线下分销','企业采购','直营网店'].includes(data.channel))throw new Error('请选择有效订单渠道。')
    if(!data.items?.length)throw new Error('请添加至少一条商品。')
    const inputItems=data.items.map((x:Row)=>{const product=skuById(db,x.skuId,true);assertPhysicalSku(db,product.id);const quantity=Number(x.quantity),price=Number(x.price);if(!Number.isFinite(quantity)||quantity<=0||!Number.isSafeInteger(quantity)||!Number.isFinite(price)||price<0)throw new Error('数量应为正整数，价格应为非负数。');return {skuId:product.id,quantity,price,skuSnapshot:skuSnapshot(db,product.id)}})
    const grouped=new Map<number,Row>();for(const item of inputItems){const found=grouped.get(item.skuId);if(found){if(found.price!==item.price)throw new Error('同一SKU请使用一致的单价。');found.quantity+=item.quantity}else grouped.set(item.skuId,{...item})};const items=[...grouped.values()]
    const id=db.sequence++,order={id,no:`OMS-${periodCode()}-${id}`,channel:data.channel,sourceType:'manual',sourceBusinessNo:`MANUAL-${id}`,paymentStatus:'not_applicable',reviewStatus:'pending',customerId:Number(data.customerId),items,totalQuantity:items.reduce((s:number,x:Row)=>s+x.quantity,0),totalPrice:Number(items.reduce((s:number,x:Row)=>s+x.quantity*x.price,0).toFixed(2)),status:'pending_review',createTime:Date.now(),remark:String(data.remark||''),history:[]}
    recordOrderEvent(order,'订单已创建，等待审核');db.tables['oms/order'].unshift(order);return order
  }
  if(action==='scan-timeout'){
    let count=0
    for(const order of rows(db,'oms/order'))if(order.status==='fulfilling'&&order.dueTime<Date.now()&&!rows(db,'wms/shipment-order').find(x=>x.id===order.taskId)?.work){exception(db,order,'timeout','超过仓储履约截止时间，请跟进仓库执行。');count++}
    return {count}
  }
  const order=find(db,'oms/order',params.id??data.orderId)
  if(action==='review'){assertSourceReady(db,order);if(order.status!=='pending_review')throw new Error('只有待审核订单可以审核。');find(db,'erp/customer',order.customerId);for(const line of order.items)skuById(db,line.skuId,true);erpOrder(db,order);order.reviewStatus='approved';order.status='approved';recordOrderEvent(order,'订单审核通过，已关联ERP销售订单');return order}
  if(action==='cancel'){cancel(db,order,String(data.note||''));return order}
  if(action==='intercept'){
    if(!['approved','fulfilling','exception'].includes(order.status))throw new Error('当前状态不支持拦截。')
    if(!String(data.note||'').trim())throw new Error('请填写拦截原因。')
    exception(db,order,'intercept',data.note);return order
  }
  if(action==='check-stock')return availability(db,order,Number(data.warehouseId))
  if(action==='allocate'){
    assertSourceReady(db,order)
    if(['requested','processing'].includes(order.cancellation?.status))throw new Error('订单待截单，不能分仓。')
    if(order.status!=='approved')throw new Error('请先审核订单或处理异常，再分配仓库。')
    if(order.taskId&&find(db,'wms/shipment-order',order.taskId).status===0)throw new Error('订单已有执行中的仓储任务，不能重复下发。')
    const warehouseId=Number(data.warehouseId),checks=availability(db,order,warehouseId)
    if(checks.some(x=>!x.sufficient)){order.warehouseId=warehouseId;exception(db,order,'stock_shortage','所选仓库可用库存不足，未创建出库任务。');return {ok:false,message:'库存不足，已记录缺货异常，未下发仓库。'}}
    const erp=erpOrder(db,order),id=db.sequence++
    const task={id,no:`CK-${periodCode()}-${id}`,omsOrderId:order.id,omsStage:'released',omsBlocked:false,type:201,status:0,warehouseId,merchantId:order.customerId,erpOrderId:erp.id,bizOrderNo:erp.no,orderTime:Date.now(),createTime:Date.now(),updateTime:Date.now(),creator:'1',creatorName:'供应链管理员',updater:'1',updaterName:'供应链管理员',remark:`OMS订单：${order.no}`,totalQuantity:order.totalQuantity,totalPrice:order.totalPrice,details:order.items.map((x:Row)=>({id:db.sequence++,itemId:x.skuId,skuId:x.skuId,skuSnapshot:x.skuSnapshot??skuSnapshot(db,x.skuId),warehouseId,quantity:x.quantity,price:x.price,totalPrice:x.price*x.quantity}))}
    db.tables['wms/shipment-order'].unshift(task);Object.assign(order,{status:'fulfilling',warehouseId,taskId:id,dueTime:Date.now()+24*3600000});recordOrderEvent(order,`仓库分配完成，已创建出库任务 ${task.no}`);return {ok:true,taskId:id}
  }
  if(action==='pick'||action==='verify'){
    assertSourceReady(db,order)
    const task=find(db,'wms/shipment-order',order.taskId)
    if(task.work)throw new Error('请使用货位作业及扫码复核。')
    if(order.status!=='fulfilling'||task.status!==0||task.omsBlocked)throw new Error('订单已暂停或任务不可执行。')
    const expected=action==='pick'?'released':'picked';if(task.omsStage!==expected)throw new Error('作业步骤不允许跳过或重复确认。')
    if(availability(db,order,task.warehouseId).some(x=>!x.sufficient)){exception(db,order,'stock_difference','作业确认时发现库存数量不足，已暂停任务。');return {ok:false,message:'发现库存差异，已暂停任务。'}}
    task.omsStage=action==='pick'?'picked':'verified';recordOrderEvent(order,action==='pick'?'仓库拣货确认完成':'仓库复核确认完成');return {ok:true}
  }
  if(action==='report-difference'){
    if(rows(db,'wms/shipment-order').find(x=>x.id===order.taskId)?.work)throw new Error('请在货位作业中上报数量差异。')
    if(order.status!=='fulfilling')throw new Error('仅履约中订单可报告作业差异。')
    if(!String(data.note||'').trim())throw new Error('请填写差异情况。')
    exception(db,order,'stock_difference',data.note);return order
  }
  if(action==='resolve'){
    const record=find(db,'oms/exception',data.exceptionId)
    if(record.orderId!==order.id||record.status!=='open')throw new Error('异常已处理或不属于当前订单。')
    if(!['stock_shortage','stock_difference','timeout','intercept'].includes(record.type))throw new Error('请按该异常对应的作业流程处理。')
    const detailed=rows(db,'wms/shipment-order').find(x=>x.id===order.taskId)?.work
    if(detailed&&(record.type!=='intercept'||data.resolution==='retry'))throw new Error('当前货位作业不能通过旧处理方式继续。')
    const note=String(data.note||'').trim();if(!note)throw new Error('请填写处理结果。')
    if(data.resolution==='cancel'){cancel(db,order,note);return order}
    if(detailed&&rows(db,'oms/exception').some(x=>x.orderId===order.id&&x.id!==record.id&&x.status==='open'&&['pick_short','review_difference','cancel_request'].includes(x.type))){
      Object.assign(record,{status:'resolved',result:note,resolvedTime:Date.now()})
      recordOrderEvent(order,`拦截已处理，仓储异常仍待处理：${note}`)
      return order
    }
    if(!['retry','continue'].includes(data.resolution))throw new Error('请选择处理方案。')
    if(['cancelled','completed'].includes(order.status))throw new Error('终态订单不能恢复履约。')
    if(!detailed&&data.resolution==='continue'&&rows(db,'oms/exception').some(x=>x.orderId===order.id&&x.id!==record.id&&x.status==='open')){
      Object.assign(record,{status:'resolved',result:note,resolution:data.resolution,resolvedTime:Date.now()})
      if(record.type==='stock_difference'&&order.taskId)find(db,'wms/shipment-order',order.taskId).omsStage='released'
      recordOrderEvent(order,`已处理一项异常，其余阻断仍有效：${note}`)
      return order
    }
    if(data.resolution==='retry'){
      assertSourceReady(db,order)
      if(order.taskId){const task=find(db,'wms/shipment-order',order.taskId);if(task.status===4)throw new Error('已出库任务不能重新分配。');task.status=5;task.omsBlocked=true}
      order.taskId=undefined;order.warehouseId=undefined;order.status='approved'
    }else{
      assertSourceReady(db,order)
      if(order.taskId){const task=find(db,'wms/shipment-order',order.taskId);if(availability(db,order,task.warehouseId).some(x=>!x.sufficient))throw new Error('库存仍不足，请选择重新分配或取消订单。');task.omsBlocked=false;if(record.type==='stock_difference')task.omsStage='released';order.status='fulfilling'}else {if(order.warehouseId&&availability(db,order,order.warehouseId).some(x=>!x.sufficient))throw new Error('库存仍不足，请选择重新分配或取消订单。');order.status='approved'}
    }
    // 当前采用订单级人工处理，关闭同一订单尚未关闭的基础异常。
    for(const record of rows(db,'oms/exception').filter(x=>x.orderId===order.id&&x.status==='open'&&['stock_shortage','stock_difference','timeout','intercept'].includes(x.type)))Object.assign(record,{status:'resolved',result:note,resolution:data.resolution,resolvedTime:Date.now()})
    recordOrderEvent(order,`异常处理：${note}`);return order
  }
  throw new Error('该操作暂未开放。')
}
