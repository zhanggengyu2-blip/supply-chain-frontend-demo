import type { Database, Row } from './seed.ts'
import { rows } from './master-data.ts'
import { BOM, BUNDLE, handleComposition } from './composition.ts'

export function initializeComposition(db: Database) {
  if (db.tables[BOM] && db.tables[BUNDLE]) return false
  // Existing product IDs, inventory and user-created master data are never re-seeded.
  const seed = !db.tables[BOM] && !db.tables[BUNDLE]
  db.tables[BOM] ??= []
  db.tables[BUNDLE] ??= []
  const fixtures = [
    ['PC001','电脑主机',3200], ['CPU001','处理器',880], ['MB001','主板',450], ['GPU001','显卡',1200],
    ['RAM001','内存',180], ['MON001','办公显示器',750], ['KEY001','键盘',120],
    ['PCPRO001','双屏工作站',5650], ['BUNDLE-OFFICE001','办公电脑套餐',3999]
  ] as const
  if (!seed || !rows(db,'erp/product-category').some(row=>row.id===1) || !rows(db,'erp/product-unit').some(row=>row.id===1)
      || rows(db,'erp/product').some(row => fixtures.some(([code]) => code === String(row.skuCode).trim().toUpperCase()))) return true

  const ids = new Map<string, number>()
  const now = Date.now()
  for (const [skuCode, name, salePrice] of fixtures) {
    const id = db.sequence++
    ids.set(skuCode, id)
    db.tables['erp/product'].push({ id, skuCode, name, standard:'标准款', categoryId:1, unitId:1,
      status:0, barCode:`CAT-${skuCode}`, purchasePrice:salePrice*0.7, salePrice, createTime:now })
  }
  const item = (code: string, quantity = 1) => ({ skuId: ids.get(code)!, quantity })
  const first = handleComposition(db, BOM, 'create', {}, { skuId:ids.get('PC001'),
    items:[item('CPU001'),item('MB001'),item('GPU001'),item('RAM001',2)] })
  handleComposition(db, BOM, 'publish', {id:first}, {})
  const station = handleComposition(db, BOM, 'create', {}, { skuId:ids.get('PCPRO001'),
    items:[item('PC001'),item('MON001',2)] })
  handleComposition(db, BOM, 'publish', {id:station}, {})
  handleComposition(db, BUNDLE, 'create', {}, { skuId:ids.get('BUNDLE-OFFICE001'),
    items:[item('PC001'),item('MON001'),item('KEY001')] })

  for (const { id: warehouseId } of rows(db, 'erp/warehouse').filter(row => [1,2].includes(row.id))) {
    const receiptId = db.sequence++
    const receiptNo = `RK-CATALOG-${warehouseId}`
    const quantities = warehouseId === 1 ? [50,30,100] : [12,20,40]
    const details: Row[] = []
    for (const [index,code] of ['PC001','MON001','KEY001'].entries()) {
      const skuId = ids.get(code)!, quantity = quantities[index]
      details.push({ id:db.sequence++, skuId, itemId:skuId, warehouseId, quantity, price:0, totalPrice:0 })
      db.tables['wms/inventory'].push({ id:db.sequence++, warehouseId, skuId, itemId:skuId, quantity })
      db.tables['wms/inventory-history'].push({ id:db.sequence++, warehouseId, skuId, itemId:skuId, quantity,
        beforeQuantity:0, afterQuantity:quantity, orderId:receiptId, orderNo:receiptNo,
        orderType:1, sourceDocumentType:'wms/receipt-order', createTime:now, remark:'期初库存' })
    }
    db.tables['wms/receipt-order'].push({ id:receiptId, no:receiptNo, warehouseId, type:101, orderTime:now,
      createTime:now, status:4, details, totalQuantity:quantities.reduce((sum,n)=>sum+n,0),
      totalPrice:0, remark:'产品期初库存建账' })
  }
  return true
}
