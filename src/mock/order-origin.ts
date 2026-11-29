import type {Database,Row} from './seed.ts'

export const ORDER_SOURCES:Record<string,string>={platform:'电商平台',erp:'ERP',manual:'人工'}
export const PLATFORMS:Record<string,string>={taobao:'淘宝',jd:'京东',douyin:'抖音电商',pdd:'拼多多'}
export const PAYMENTS:Record<string,string>={paid:'已支付',unpaid:'未支付',refunded:'已退款',not_applicable:'不适用'}
export const REVIEW_STATUS:Record<string,string>={pending:'待审核',approved:'已审核'}
export const commercialFingerprint=(source:Row)=>JSON.stringify({customerId:source.customerId,items:source.items.map((x:Row)=>({skuCode:x.externalSkuId??x.skuCode,...(x.externalProductId?{externalProductId:x.externalProductId}:{}),quantity:x.quantity,price:x.price})),totalPrice:source.totalPrice})
export const sourceFingerprint=(source:Row)=>JSON.stringify({commercial:commercialFingerprint(source),paymentStatus:source.paymentStatus,orderStatus:source.orderStatus,recipient:source.recipient,address:source.address})
export function assertSourceReady(db:Database,order:Row){
 if(order.sourceType==='platform'){
  const source=db.tables['oms/platform-order']?.find(x=>x.id===order.sourceOrderId)
  if(!source)throw new Error('来源订单不存在，请核对渠道接入。')
  if(source.orderStatus!=='open'||source.paymentStatus!=='paid'||order.paymentStatus!=='paid')throw new Error('来源订单未支付、退款或已取消，不允许审核及仓储履约。')
  if(order.sourceCommercialFingerprint!==commercialFingerprint(source))throw new Error('来源商品或金额已变更，请先同步并处理差异。')
 }
 if(order.sourceType==='erp'){
  const erp=db.tables['erp/sale-order'].find(x=>x.id===order.erpOrderId)
  if(!erp||erp.status!==20||erp.omsCancelled)throw new Error('来源ERP销售单不满足已审核履约条件。')
 }
}
