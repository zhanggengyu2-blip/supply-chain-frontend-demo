// 全部为人为构造的虚构资料。未读取、复制原系统中的客户、人员或订单。
export type Row = Record<string, any>
import { initializeOms } from './oms.ts'
import { initializeChannels } from './channels.ts'
import { supplierNames, customerNames, warehouseNames, periodCode } from './presentation.ts'
export type Database = { version: number; sequence: number; tables: Record<string, Row[]>; stockAlertHistoryReady?: true }
export const STORAGE_KEY = 'supply-chain-frontend-demo:v1'
export function makeSeed(): Database {
  const tables: Record<string, Row[]> = {}
  const stamp = (days=0) => { const d=new Date(); d.setDate(d.getDate()-days); d.setHours(10,0,0,0); return d.getTime() }
  const common = {status:0,sort:1,creator:'1',creatorName:'供应链管理员',updater:'1',updaterName:'供应链管理员',createTime:stamp(8),updateTime:stamp(0)}
  tables['erp/product-category']=[{id:1,name:'日用百货',parentId:0,status:0},{id:2,name:'包装耗材',parentId:0,status:0}]
  tables['erp/product-unit']=[{id:1,name:'件',...common},{id:2,name:'箱',...common}]
  tables['erp/supplier']=supplierNames.map((name,i)=>({...common,id:i+1,name,contact:['陈宁','刘琪','周远','宋佳'][i],mobile:'',telephone:'',email:`purchase${i+1}@chenghe.example`,sort:i+1,remark:'长期合作，月结30天',taxPercent:0}))
  tables['erp/customer']=customerNames.map((name,i)=>({...common,id:101+i,name,contact:['许文','陈安','林辰'][i],mobile:'',email:`business${i+1}@qichuan.example`,remark:'渠道客户，按月对账'}))
  tables['erp/warehouse']=warehouseNames.map((name,i)=>({...common,id:i+1,name,code:`WH-00${i+1}`,address:['华东区域仓储中心','华南区域仓储中心','华北区域仓储中心'][i],defaultStatus:i===0,remark:'区域库存统一管理'}))
  tables['erp/account']=[{...common,id:1,name:'主营业务结算账户',defaultStatus:true,accountNo:'JSZH-001'}]
  const names=['保温杯','收纳盒','便携雨伞','帆布袋','桌面支架','便签本','清洁刷','保鲜盒','文件夹','抽纸','纸箱','胶带','缓冲袋','封箱贴','快递袋','标签纸']
  tables['erp/product']=names.map((name,i)=>({...common,id:i+1,name,categoryId:i<10?1:2,unitId:1,standard:'标准款',barCode:`BC${String(i+1).padStart(6,'0')}`,purchasePrice:12+i*3,salePrice:20+i*4,minPrice:15+i*3,remark:'常规备货商品'}))
  tables['wms/item-category']=tables['erp/product-category'].map(x=>({...x}))
  tables['wms/item-brand']=[{id:1,name:'澄禾生活',...common}]
  tables['wms/item']=tables['erp/product'].map(p=>({...common,id:p.id,name:p.name,code:`ITEM-${String(p.id).padStart(3,'0')}`,categoryId:p.categoryId,brandId:1,unit:'件',skus:[{id:p.id,itemId:p.id,name:'标准款',code:`SKU-${String(p.id).padStart(3,'0')}`,barCode:p.barCode,costPrice:p.purchasePrice,sellingPrice:p.salePrice,length:20,width:15,height:10,grossWeight:0.5,netWeight:0.4}]}))
  tables['wms/inventory']=[]; tables['wms/inventory-history']=[]
  let seq=100000
  const detail=(id:number,quantity:number,warehouseId=1):Row=>{const p=tables['erp/product'][id-1];return {id:seq++,itemId:id,skuId:id,warehouseId,quantity,price:p.purchasePrice,totalPrice:quantity*p.purchasePrice,checkQuantity:quantity}}
  const order=(id:number,no:string,warehouseId:number,status:number,details:Row[],other:Row={})=>({...common,id,no,warehouseId,status,orderTime:stamp(1),details,totalQuantity:details.reduce((s,d)=>s+d.quantity,0),totalPrice:details.reduce((s,d)=>s+d.totalPrice,0),...other})
  tables['wms/receipt-order']=tables['erp/warehouse'].map(w=>{
    const details=tables['erp/product'].map(p=>detail(p.id,30+(p.id*11+w.id*7)%70,w.id))
    details.forEach(d=>{tables['wms/inventory'].push({id:seq++,skuId:d.skuId,itemId:d.itemId,warehouseId:w.id,quantity:d.quantity});tables['wms/inventory-history'].push({...d,id:seq++,beforeQuantity:0,afterQuantity:d.quantity,orderType:1,orderId:4000+w.id,orderNo:`RK-INIT-00${w.id}`,createTime:stamp(8),remark:'期初入库'})})
    return order(4000+w.id,`RK-INIT-00${w.id}`,w.id,4,details,{type:101,merchantId:1,bizOrderNo:`OPEN-${periodCode()}`,orderTime:stamp(8),remark:'期初库存建账'})
  })
  const erpItem=(productId:number,count:number):Row=>{const p=tables['erp/product'][productId-1];return {id:seq++,productId,productUnitId:1,productPrice:p.purchasePrice,count,totalPrice:count*p.purchasePrice,totalProductPrice:count*p.purchasePrice,taxPrice:0,taxPercent:0,inCount:0,outCount:0,returnCount:0}}
  for (const kind of ['purchase','sale']) {
    tables[`erp/${kind}-order`]=Array.from({length:12},(_,i)=>{
      const items=[erpItem(i%8+1,kind==='purchase'?40:8),erpItem((i+2)%8+1,kind==='purchase'?20:6)]
      return {...common,id:(kind==='purchase'?1001:2001)+i,no:`${kind==='purchase'?'PO':'SO'}-${periodCode()}-${String(i+1).padStart(3,'0')}`,supplierId:i%4+1,customerId:101+i%3,accountId:1,saleUserId:1,orderTime:stamp(i),status:i%4===3?10:20,items,totalCount:items.reduce((s,x)=>s+x.count,0),totalPrice:items.reduce((s,x)=>s+x.totalPrice,0),totalProductPrice:items.reduce((s,x)=>s+x.totalPrice,0),discountPercent:0,discountPrice:0,depositPrice:0,inCount:0,outCount:0,returnCount:0,remark:'常规业务订单，按约定交期履约',fileUrl:''}
    })
  }
  const purchase= tables['erp/purchase-order'][0]
  tables['erp/purchase-in']=[{...common,id:3001,no:`PI-${periodCode()}-001`,status:10,supplierId:1,accountId:1,orderId:1001,orderNo:purchase.no,inTime:stamp(0),totalCount:12,totalPrice:144,totalProductPrice:144,otherPrice:0,discountPercent:0,discountPrice:0,paymentPrice:0,fileUrl:'',remark:'关联采购入库，待仓库确认收货',items:[{...erpItem(1,12),warehouseId:1,orderItemId:purchase.items[0].id}]}]
  tables['wms/shipment-order']=[1,2,3].map((n)=>{
    const sales=tables['erp/sale-order'][n-1]
    return order(5000+n,`CK-${periodCode()}-00${n}`,1,0,sales.items.map((x:Row)=>detail(x.productId,x.count)),{type:201,merchantId:sales.customerId,bizOrderNo:sales.no,remark:'按销售订单备货出库'})
  })
  tables['wms/receipt-order'].unshift(order(4010,`RK-${periodCode()}-001`,1,0,[detail(1,12)],{type:101,merchantId:1,bizOrderNo:purchase.no,erpPurchaseInId:3001,remark:'关联采购入库，待仓库确认收货'}))
  tables['wms/movement-order']=[order(6001,`YK-${periodCode()}-001`,1,0,[{...detail(1,5),sourceWarehouseId:1,targetWarehouseId:2}],{sourceWarehouseId:1,targetWarehouseId:2,remark:'华东中心仓向华南周转仓调拨5件'})]
  const stock=tables['wms/inventory'].find(x=>x.warehouseId===1&&x.skuId===2)!
  tables['wms/check-order']=[order(7001,`PK-${periodCode()}-001`,1,0,[{...detail(2,stock.quantity),inventoryId:stock.id,checkQuantity:stock.quantity-2}],{remark:'实盘短少2件，待盘点确认',totalQuantity:-2})]
  const incomingOrder = tables['erp/purchase-order'].find(row => row.id === 1010)!
  const incomingLine = incomingOrder.items.find((line: Row) => line.productId === 2)
  const arrival = new Date(stamp(-5)).toLocaleDateString('sv-SE')
  incomingLine.warehouseId = 3
  incomingLine.batches = [{
    id: seq++, warehouseId: 3, quantity: 12, initial: arrival, latest: arrival,
    promised: arrival, received: 0, closed: 0, history: []
  }]
  return initializeChannels(initializeOms({version:2,sequence:seq,tables}))
}
