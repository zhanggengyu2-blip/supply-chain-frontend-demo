import type {Database,Row} from '../mock/seed.ts'
export function summarizeSupplyChain(db:Database){
 const t=db.tables,sales=t['erp/sale-order']||[],purchase=t['erp/purchase-order']||[]
 const pending=(rows:Row[],key:string)=>rows.filter(r=>r.status===20&&Number(r.totalCount)>Number(r[key]||0))
 const openSales=pending(sales,'outCount'),openPurchase=pending(purchase,'inCount')
 const tasks=[['receipt','入库管理'],['shipment','出库管理'],['movement','移库管理'],['check','库存盘点']].map(([key,title])=>({key,title,path:`/wms/order/${key}`,count:(t[`wms/${key}-order`]||[]).filter(r=>r.status===0).length}))
 const inventory=t['wms/inventory']||[]
 const discrepancies=(t['wms/check-order']||[]).filter(r=>r.status===0&&r.details?.some((d:Row)=>Number(d.checkQuantity)!==Number(d.quantity)))
 return {pendingSalesQuantity:openSales.reduce((s,r)=>s+Math.max(0,r.totalCount-(r.outCount||0)),0),pendingPurchaseQuantity:openPurchase.reduce((s,r)=>s+Math.max(0,r.totalCount-(r.inCount||0)),0),inventoryQuantity:inventory.reduce((s,r)=>s+Number(r.quantity||0),0),pendingTasks:tasks.reduce((s,r)=>s+r.count,0),tasks,
 warehouses:(t['erp/warehouse']||[]).map(r=>({id:r.id,name:r.name,quantity:inventory.filter(x=>x.warehouseId===r.id).reduce((s,x)=>s+x.quantity,0)})),
 sales:openSales.slice(0,6).map(r=>({...r,customerName:(t['erp/customer']||[]).find(c=>c.id===r.customerId)?.name||'—',remaining:r.totalCount-(r.outCount||0)})),
 purchase:openPurchase.slice(0,5).map(r=>({...r,supplierName:(t['erp/supplier']||[]).find(c=>c.id===r.supplierId)?.name||'—',remaining:r.totalCount-(r.inCount||0)})),
 attention:[{title:'采购订单待审批',count:purchase.filter(r=>r.status===10).length,path:'/erp/purchase/order',description:'确认采购信息后进入执行环节'},{title:'销售订单待审批',count:sales.filter(r=>r.status===10).length,path:'/erp/sale/order',description:'核对订单信息与履约条件'},{title:'盘点差异待确认',count:discrepancies.length,path:'/wms/order/check',description:'核实账面库存与实盘数量差异'}]}
}
