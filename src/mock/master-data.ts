import type { Database, Row } from './seed.ts'
import { validateStockAlertDays } from './stock-alert-parameters.ts'

export const MASTER_DATA_VERSION = 3
export const rows = (db: Database, key: string): Row[] => db.tables[key] ?? []
const records = (db: Database, key: string): Row[] => db.tables[key] ??= []
const clean = (value: unknown) => String(value ?? '').trim()
const codeKey = (value: unknown) => clean(value).toUpperCase()
const productFields = ['name','skuCode','standard','barCode','unitId','categoryId','status','purchasePrice','salePrice','minPrice','expiryDay','weight','remark']
const warehouseFields = ['code','name','address','remark','sort','defaultStatus']
const packagingFields = ['warehouseBarcode','packaging','length','width','height','grossWeight','netWeight']
const selectFields = (data: Row, fields: string[]) => Object.fromEntries(fields.filter(key => Object.hasOwn(data, key)).map(key => [key, data[key]]))

export function skuById(db: Database, value: unknown, enabled = false) {
  const id = Number(value)
  const matches = rows(db, 'erp/product').filter(x => x.id === id)
  if (!Number.isSafeInteger(id) || id <= 0 || matches.length !== 1) throw new Error('内部 SKU 不存在或 ID 冲突，请核对商品资料。')
  const sku = matches[0]
  if (enabled && sku.status !== 0) throw new Error('商品已停用。')
  if (enabled && (!sku.skuCode || rows(db, 'erp/product').filter(x => codeKey(x.skuCode) === codeKey(sku.skuCode)).length !== 1)) {
    throw new Error('企业 SKU 编码缺失或冲突，请在 ERP 商品资料修复。')
  }
  return sku
}

export function skuSnapshot(db: Database, id: unknown, line: Row = {}) {
  const matches = rows(db, 'erp/product').filter(x => x.id === Number(id))
  const sku = matches.length === 1 ? matches[0] : undefined
  return {
    name: line.productName || line.itemName || sku?.name,
    code: line.skuCode || sku?.skuCode,
    standard: line.productStandard || line.skuName || sku?.standard,
    unit: line.productUnitName || line.unitName || line.unit ||
      rows(db, 'erp/product-unit').find(x => x.id === (line.productUnitId ?? sku?.unitId))?.name,
    barCode: line.productBarCode || sku?.barCode
  }
}

export const isVirtualSalesSku = (db: Database, skuId: number) =>
  rows(db, 'erp/bundle').some(row => row.skuId === skuId)

export function assertPhysicalSku(db: Database, skuId: number) {
  if (isVirtualSalesSku(db, skuId)) {
    throw new Error('虚拟组合销售 SKU 仅供可售参考，当前单据无法按组件执行，请选择实物 SKU。')
  }
}

export function warehouseProducts(db: Database) {
  return rows(db, 'erp/product').filter(sku => !isVirtualSalesSku(db, sku.id)).map(sku => {
    const extension = rows(db, 'wms/item').find(x => x.id === sku.id)
    const unit = rows(db, 'erp/product-unit').find(x => x.id === sku.unitId)?.name
    return {
      id: sku.id, code: extension?.code || `ITEM-${sku.id}`, name: sku.name,
      categoryId: sku.categoryId, unit, status: sku.status, masterDataIssue: sku.masterDataIssue,
      brandId: extension?.brandId, remark: extension?.remark, createTime: sku.createTime,
      skus: [{ id: sku.id, itemId: sku.id, name: sku.standard || '标准款', code: sku.skuCode,
        barCode: extension?.warehouseBarcode || sku.barCode, costPrice: sku.purchasePrice,
        sellingPrice: sku.salePrice, ...selectFields(extension || {}, packagingFields) }]
    }
  })
}

const skuLine = (line: Row, id: number) => [line.skuId, line.productId, line.itemId, line.wrongSkuId].some(value => Number(value) === id)
const warehouseLine = (line: Row, id: number) => [
  line.warehouseId, line.sourceWarehouseId, line.targetWarehouseId, line.preferredWarehouseId, line.primaryId, line.selectedId
].some(value => Number(value) === id)

function uses(db: Database, check: (row: Row) => boolean, excludedTables: string[]) {
  return Object.entries(db.tables).some(([key, items]) => !excludedTables.includes(key) && items.some(row =>
    check(row) || ['items','details','lines','candidates'].some(field =>
      Array.isArray(row[field]) && row[field].some((line: Row) => check(line) || line.inventory?.some(check) || line.batches?.some(check)))))
}
export const skuReferenced = (db: Database, id: number, ignore: string[] = []) =>
  uses(db, row => skuLine(row, id), ['erp/product', 'wms/item', 'master-data/legacy-item', ...ignore])
export const warehouseReferenced = (db: Database, id: number) => uses(db, row => warehouseLine(row, id), ['erp/warehouse'])

export function applyProduct(db: Database, row: Row, existing?: Row) {
  const fields = selectFields(row, productFields)
  fields.name = clean(fields.name)
  fields.skuCode = clean(fields.skuCode)
  fields.unitId = Number(fields.unitId)
  fields.categoryId = Number(fields.categoryId)
  fields.status = Number(fields.status ?? 0)
  if (!fields.name || !fields.skuCode) throw new Error('请填写商品名称和企业 SKU 编码。')
  if (rows(db, 'erp/product').some(x => x.id !== row.id && codeKey(x.skuCode) === codeKey(fields.skuCode))) {
    throw new Error('企业 SKU 编码已存在，请使用唯一编码。')
  }
  if (!rows(db, 'erp/product-unit').some(x => x.id === fields.unitId) ||
      !rows(db, 'erp/product-category').some(x => x.id === fields.categoryId) || ![0, 1].includes(fields.status)) {
    throw new Error('请选择有效的商品分类、计量单位和状态。')
  }
  if (existing && skuReferenced(db, row.id) &&
      (existing.unitId !== fields.unitId || (existing.skuCode && !existing.masterDataIssue && existing.skuCode !== fields.skuCode))) {
    throw new Error('该 SKU 已关联业务，不能修改企业编码或基本单位。')
  }
  return { ...selectFields(row, ['id','createTime','updateTime','creator','creatorName','updater','updaterName','caseKey','no']), ...fields }
}

export function updateWarehouseProduct(db: Database, id: number, data: Row) {
  skuById(db, id)
  assertPhysicalSku(db, id)
  const fields = selectFields(data, ['brandId','remark',...packagingFields])
  if (Object.keys(data).some(key => ![...Object.keys(fields), 'id'].includes(key))) {
    throw new Error('请在 ERP 维护商品基础资料。')
  }
  if (fields.brandId && !rows(db, 'wms/item-brand').some(x => x.id === Number(fields.brandId))) throw new Error('品牌不存在。')
  for (const key of ['length','width','height','grossWeight','netWeight']) {
    if (fields[key] != null && (!Number.isFinite(fields[key]) || fields[key] < 0)) throw new Error('包装尺寸和重量应为非负数。')
  }
  fields.warehouseBarcode = clean(fields.warehouseBarcode)
  if (fields.warehouseBarcode && rows(db, 'wms/item').some(x => x.id !== id && codeKey(x.warehouseBarcode) === codeKey(fields.warehouseBarcode))) {
    throw new Error('该仓储条码已被其他 SKU 使用。')
  }
  let extension = rows(db, 'wms/item').find(x => x.id === id)
  if (!extension) records(db, 'wms/item').push(extension = { id })
  Object.assign(extension, fields)
}

export function applyWarehouse(db: Database, row: Row) {
  const fields = selectFields(row, warehouseFields)
  fields.code = clean(fields.code)
  fields.name = clean(fields.name)
  if (!fields.code || !fields.name) throw new Error('请填写仓库名称和编号。')
  if (rows(db, 'erp/warehouse').some(x => x.id !== row.id && codeKey(x.code) === codeKey(fields.code))) throw new Error('仓库编号已存在。')
  fields.stockAlertDays = validateStockAlertDays(row.stockAlertDays)
  fields.defaultStatus = fields.defaultStatus === true
  if (fields.defaultStatus) rows(db, 'erp/warehouse').forEach(x => { if (x.id !== row.id) x.defaultStatus = false })
  return fields
}

export function ensureLocation(db: Database, warehouseId: number, bin: string) {
  const list = records(db, 'wms/location')
  const found = list.filter(x => x.warehouseId === warehouseId && x.code === bin)
  if (found.length > 1 || rows(db, 'erp/warehouse').filter(x => x.id === warehouseId).length !== 1 || !clean(bin)) {
    throw new Error('仓库或货位无法唯一确认，请核查主数据。')
  }
  if (found.length) return found[0]
  const row = { id: db.sequence++, warehouseId, code: bin, name: bin }
  list.push(row)
  return row
}

export function handleLocation(db: Database, action: string, params: Row, data: Row) {
  const list = records(db, 'wms/location')
  const warehouseId = Number(data.warehouseId ?? params.warehouseId)
  if (rows(db, 'erp/warehouse').filter(x => x.id === warehouseId).length !== 1) throw new Error('仓库不存在或 ID 冲突。')
  if (action === 'list') return list.filter(x => x.warehouseId === warehouseId)
  const existing = list.find(x => x.id === Number(params.id) && x.warehouseId === warehouseId)
  if (action !== 'create' && !existing) throw new Error('货位不存在或不属于当前仓库。')
  if (action === 'delete') {
    if (uses(db, row => Number(row.locationId) === existing!.id || (Number(row.warehouseId) === warehouseId && row.bin === existing!.code), ['wms/location'])) {
      throw new Error('货位已有库存或业务引用，不能删除。')
    }
    list.splice(list.indexOf(existing!), 1)
    return true
  }
  if (!['create','update'].includes(action)) throw new Error('该货位操作暂未开放。')
  const code = clean(data.code)
  const name = clean(data.name)
  if (!name || !/^[a-zA-Z0-9_-]{1,24}$/.test(code)) throw new Error('请填写货位名称和 1 至 24 位字母、数字、短横线或下划线编号。')
  if (existing && existing.code !== code) throw new Error('货位编号创建后不可修改。')
  if (list.some(x => x !== existing && x.warehouseId === warehouseId && codeKey(x.code) === codeKey(code))) throw new Error('同一仓库的货位编号不能重复。')
  if (existing) Object.assign(existing, { name })
  else list.push({ id: db.sequence++, warehouseId, code, name })
  return true
}

const skuDocuments = ['oms/order','erp/sale-order','erp/purchase-order','erp/purchase-in',
  'wms/shipment-order','wms/receipt-order','wms/check-order','wms/movement-order']
export function refreshMasterReferences(db: Database) {
  const uniqueIds = (list: Row[]) => {
    const counts = new Map<number, number>()
    for (const row of list) counts.set(row.id, (counts.get(row.id) || 0) + 1)
    return new Set([...counts].filter(([, count]) => count === 1).map(([id]) => id))
  }
  const productIds = uniqueIds(rows(db, 'erp/product'))
  const warehouseIds = uniqueIds(rows(db, 'erp/warehouse'))
  const codeCounts = new Map<string, number>()
  for (const product of rows(db, 'erp/product')) {
    const code = codeKey(product.skuCode)
    codeCounts.set(code, (codeCounts.get(code) || 0) + 1)
  }
  for (const product of rows(db, 'erp/product')) {
    const code = codeKey(product.skuCode)
    product.masterDataIssue = !productIds.has(product.id) ? '内部 SKU ID 冲突，待修复' : !code ? '企业 SKU 编码待核对' : codeCounts.get(code)! > 1 ? '企业 SKU 编码冲突，待修复' : undefined
  }
  function annotate(row: Row, warehouseId = row.warehouseId) {
    const skuId = row.skuId ?? row.productId
    const badSku = skuId != null && !productIds.has(Number(skuId))
    const badWarehouse = [warehouseId, row.sourceWarehouseId, row.targetWarehouseId].some(id => id != null && !warehouseIds.has(Number(id)))
    let badLocation = false
    if (warehouseId != null && row.bin && !badWarehouse) {
      if (row.locationId == null) {
        const found = rows(db, 'wms/location').filter(x => x.warehouseId === Number(warehouseId) && x.code === row.bin)
        if (found.length <= 1) row.locationId = ensureLocation(db, Number(warehouseId), row.bin).id
        else badLocation = true
      } else badLocation = !rows(db, 'wms/location').some(x => x.id === row.locationId && x.warehouseId === Number(warehouseId) && x.code === row.bin)
    }
    row.referenceIssue = badSku ? '内部 SKU 引用待修复' : badWarehouse ? '仓库引用待修复' : badLocation ? '货位引用待修复' : undefined
  }
  for (const key of skuDocuments) {
    for (const document of rows(db, key)) {
      annotate(document)
      const parentChecks: [string,string][] = [['erpOrderId','erp/sale-order'],['erpPurchaseInId','erp/purchase-in'],['erpPurchaseOrderId','erp/purchase-order']]
      if (key==='erp/purchase-in') parentChecks.push(['orderId','erp/purchase-order'])
      if (parentChecks.some(([field,table])=>document[field]!=null && rows(db,table).filter(x=>x.id===Number(document[field])).length!==1)){
        document.referenceIssue ||= '关联 ERP 单据待修复'
      }
      for (const line of (document.items || document.details || []) as Row[]) {
        annotate(line, line.warehouseId ?? document.warehouseId)
        const id = line.skuId ?? line.productId
        if (id != null && !line.skuSnapshot) line.skuSnapshot = skuSnapshot(db, id, line)
      }
      if ((document.items || document.details || []).some((x: Row) => x.referenceIssue)) document.referenceIssue ||= '单据存在待修复明细'
      for (const line of [...(document.work?.reserved || []), ...(document.work?.picked || [])]) annotate(line, document.warehouseId)
    }
  }
  for (const key of ['wms/inventory','wms/inventory-history','wms/bin-stock','wms/bin-check','wms/isolation','wms/disposition','wms/stock-state-log','oms/sku-mapping','wms/picking-task']) {
    for (const row of rows(db, key)) {
      annotate(row)
      for (const line of row.lines || []) annotate(line, row.warehouseId)
    }
  }
}

export function migrateMasterData(db: Database) {
  if (db.version >= MASTER_DATA_VERSION) return db
  const legacyItems = rows(db, 'wms/item')
  db.tables['master-data/legacy-item'] = []
  const extensions: Row[] = []
  for (const product of rows(db, 'erp/product')) {
    const candidates = legacyItems.filter(x => x.id === product.id)
    const item = candidates.length === 1 ? candidates[0] : undefined
    const sku = item?.skus?.length === 1 && item.skus[0].id === product.id ? item.skus[0] : undefined
    product.skuCode ||= clean(sku?.code)
    if (item && sku) extensions.push({ id: product.id, ...selectFields(item, ['code','brandId','remark']),
      ...selectFields(sku, packagingFields), warehouseBarcode: sku.barCode === product.barCode ? undefined : sku.barCode })
    else db.tables['master-data/legacy-item'].push(...candidates.map(row => ({ ...row, referenceIssue:'商品档案与内部 SKU 无法唯一关联，待修复' })))
  }
  db.tables['master-data/legacy-item'].push(...legacyItems.filter(x => !rows(db, 'erp/product').some(product => product.id === x.id))
    .map(row => ({ ...row, referenceIssue:'内部 SKU 不存在，待修复' })))
  db.tables['wms/item'] = extensions
  for (const [key, orderKey, foreignKey] of [
    ['wms/receipt-order','erp/purchase-order','erpPurchaseOrderId'],
    ['wms/shipment-order','erp/sale-order','erpOrderId']
  ]) for (const row of rows(db, key)) {
    if (row[foreignKey] != null || !row.bizOrderNo) continue
    const matches = rows(db, orderKey).filter(x => x.no === row.bizOrderNo)
    if (matches.length === 1) row[foreignKey] = matches[0].id
  }
  refreshMasterReferences(db)
  db.version = MASTER_DATA_VERSION
  return db
}
