import {snapshot} from '../mock/engine'
import {erpIntakeReason,CONNECTIONS} from '../mock/channels'
import request from '../config/axios'
import {shopBlockReason,appBlockReason,currentRole} from '../mock/open-platform'
export {CONNECTIONS}
export {PLATFORMS,PAYMENTS,ORDER_SOURCES,REVIEW_STATUS} from '../mock/order-origin'
export function readChannels(){
 const db=snapshot(),t=db.tables,shops=t['oms/shop']
 return {role:currentRole(db),apps:t['platform/app'].map(x=>({...x,blockReason:appBlockReason(db,x.platform)})),merchantShops:t['platform/merchant-shop'],shops:shops.map(x=>({...x,blockReason:shopBlockReason(db,x)})),
  sources:t['oms/platform-order'].map(x=>({...x,shopName:shops.find(s=>s.id===x.shopId)?.name,omsNo:t['oms/order'].find(o=>o.id===x.omsOrderId)?.no})),
  logs:t['oms/sync-log'].map(x=>({...x,shopName:shops.find(s=>s.id===x.shopId)?.name||'ERP销售订单'})),
  erpOrders:t['erp/sale-order'].map(x=>({...x,customerName:t['erp/customer'].find(c=>c.id===x.customerId)?.name,reason:erpIntakeReason(db,x),omsOrder:t['oms/order'].find(o=>o.erpOrderId===x.id)})),
  skuMappings:t['oms/sku-mapping']||[],
  products:t['erp/product'].map(x=>({id:x.id,code:x.skuCode,productName:x.name,status:x.status,masterDataIssue:x.masterDataIssue}))
 }
}
export const channelAction=(action:string,id?:number,data:any={})=>request.post({url:`/oms/channel/${action}`,params:{id},data})
export const syncSummary=(r:any)=>`新增 ${r.created}，更新 ${r.updated}，跳过 ${r.skipped}，失败 ${r.failed}`

export const authAction=(action:string,id?:number,data:any={})=>request.post({url:`/oms/authorization/${action}`,params:{id},data})
