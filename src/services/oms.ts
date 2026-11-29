import {snapshot} from '../mock/engine'
import request from '../config/axios'
export {ORDER_SOURCES,PLATFORMS,PAYMENTS,REVIEW_STATUS} from '../mock/order-origin'
export {ORDER_STATUS,EXCEPTION_TYPE,STAGES} from '../mock/oms'
export function readOms(){
  const db=snapshot(),t=db.tables
  const products=t['erp/product']||[]
  const orders=(t['oms/order']||[]).map(order=>({...order,
    shopName:t['oms/shop']?.find(x=>x.id===order.shopId)?.name||order.shopName,
    customerName:t['erp/customer'].find(x=>x.id===order.customerId)?.name||'—',
    warehouseName:t['erp/warehouse'].find(x=>x.id===order.warehouseId)?.name||'未分配',
    erpNo:t['erp/sale-order'].find(x=>x.id===order.erpOrderId)?.no,
    task:t['wms/shipment-order'].find(x=>x.id===order.taskId),
    items:order.items.map(x=>({...x,productName:x.skuSnapshot?.name||products.find(p=>p.id===x.skuId)?.name||x.referenceIssue||'—',skuCode:x.skuSnapshot?.code||products.find(p=>p.id===x.skuId)?.skuCode}))
  }))
  const exceptions=(t['oms/exception']||[]).map(x=>({...x,order:orders.find(order=>order.id===x.orderId)}))
  const counts={pending_payment:0,pending_review:0,approved:0,fulfilling:0,completed:0,exception:0,cancelled:0,intercepted:0}
  orders.forEach(order=>{counts[order.status]++})
  return {shops:t['oms/shop']||[],orders,exceptions,products,warehouses:t['erp/warehouse'],customers:t['erp/customer'],counts}
}
export const omsAction=(action:string,id?:number,data:any={})=>request.post({url:`/oms/order/${action}`,params:{id},data})
export const shipTask=(id:number)=>request.put({url:'/wms/shipment-order/complete',params:{id}})
export const money=(value:number)=>Number(value||0).toLocaleString('zh-CN',{minimumFractionDigits:2,maximumFractionDigits:2})
export const time=(value:any)=>value?new Date(value).toLocaleString('zh-CN',{hour12:false}):'—'
