import type { Database, Row } from './seed.ts'
import { rows, skuById, skuReferenced, isVirtualSalesSku } from './master-data.ts'
import { inventoryBuckets } from './fulfillment-stock.ts'

export const BUNDLE = 'erp/bundle'
export const BOM = 'erp/bom'
const scale = 1_000_000

export type Component = { skuId: number; quantity: number }
type Composition = { id: number; skuId: number; items: Component[]; status: string; remark: string; version?: number }

function components(db: Database, parentId: number, input: unknown): Component[] {
  if (!Array.isArray(input) || !input.length) throw new Error('请至少添加一个组件。')
  const seen = new Set<number>()
  return input.map(line => {
    const sku = skuById(db, line?.skuId, true)
    const quantity = Number(line?.quantity)
    const scaled = Math.round(quantity * scale)
    if (!Number.isSafeInteger(scaled) || scaled <= 0 || scaled / scale !== quantity) {
      throw new Error('组件用量必须大于 0，并且最多保留 6 位小数。')
    }
    if (sku.id === parentId) throw new Error('成品或销售 SKU 不能引用自己。')
    if (seen.has(sku.id)) throw new Error(`组件 ${sku.skuCode} 已存在，请合并用量。`)
    if (isVirtualSalesSku(db, sku.id)) throw new Error('组件必须是实物 SKU，不能使用虚拟组合销售 SKU。')
    seen.add(sku.id)
    return { skuId: sku.id, quantity: scaled / scale }
  })
}

function ensureAcyclic(db: Database, candidate: {id?: number; skuId: number; items: Component[]}, publishing = false) {
  const graph = new Map<number, Set<number>>()
  const active = rows(db, BOM).filter(row => row.id !== candidate.id && row.status !== 'retired'
    && !(publishing && row.skuId === candidate.skuId && row.status === 'published'))
  for (const row of [...active, candidate]) {
    const edges = graph.get(row.skuId) ?? new Set<number>()
    for (const line of row.items) edges.add(line.skuId)
    graph.set(row.skuId, edges)
  }
  const visiting = new Set<number>()
  const checked = new Set<number>()
  function visit(id: number) {
    if (visiting.has(id)) throw new Error('BOM 形成多级循环引用，请检查成品及组件之间的关系。')
    if (checked.has(id)) return
    visiting.add(id)
    for (const child of graph.get(id) ?? []) visit(child)
    visiting.delete(id)
    checked.add(id)
  }
  visit(candidate.skuId)
}

function displaySku(db: Database, id: number) {
  const sku = rows(db, 'erp/product').find(row => row.id === id)
  return { id, code: sku?.skuCode, name: sku?.name || '待核对 SKU',
    unit: rows(db, 'erp/product-unit').find(row => row.id === sku?.unitId)?.name,
    enabled: sku?.status === 0 && !sku.masterDataIssue }
}

function view(db: Database, key: string, row: Composition) {
  const sku = displaySku(db, row.skuId)
  return { ...row, sku,
    code: key === BOM ? `BOM-${sku.code || sku.id}-V${row.version}` : sku.code || String(sku.id),
    items: row.items.map(line => ({ ...line, sku: displaySku(db, line.skuId) })) }
}

export function productRelations(db: Database, skuId: number) {
  skuById(db, skuId)
  const usesSku = (row: Row) => row.items.some((line: Component) => line.skuId === skuId)
  return {
    produced: rows(db, BOM).filter(row => row.skuId === skuId).map(row => view(db, BOM, row as Composition)),
    usedIn: rows(db, BOM).filter(usesSku).map(row => view(db, BOM, row as Composition)),
    bundles: rows(db, BUNDLE).filter(row => row.skuId === skuId || usesSku(row)).map(row => view(db, BUNDLE, row as Composition))
  }
}

function bundleAvailability(db: Database, rawSkuId: unknown, rawWarehouseId: unknown, rawItems: unknown, status: string) {
  const warehouse = rows(db, 'erp/warehouse').find(row => row.id === Number(rawWarehouseId))
  if (!warehouse) throw new Error('请选择有效的仓库。')
  const sku = skuById(db, rawSkuId)
  // 保存后的组合可能含有已停用组件，详情仍应可查。
  const items = rawItems as Component[]
  const counts = items.map(line => {
    const component = displaySku(db, line.skuId)
    const ledger = rows(db, 'wms/inventory').find(row => row.warehouseId === warehouse.id && row.skuId === line.skuId)
    const available = ledger ? inventoryBuckets(db, warehouse.id, line.skuId).available : null
    const units = available === null ? null : Math.floor(Math.max(0, available + Number.EPSILON * Math.abs(available)) * scale)
    const count = units === null || !Number.isSafeInteger(units)
      ? null : Math.floor(units / Math.round(line.quantity * scale))
    return { sku: component, quantity: line.quantity, available, count }
  })
  const reason = status === 'disabled' ? '组合已停用'
    : sku.status !== 0 || sku.masterDataIssue ? '销售 SKU 不可用'
    : counts.some(line => !line.sku.enabled) ? '含不可用组件'
    : counts.some(line => line.count === null) ? '暂无完整库存数据，无法计算'
    : ''
  return { warehouseId: warehouse.id, reason, items: counts,
    quantity: reason ? null : Math.min(...counts.map(line => line.count!)) }
}

export const compositionReads = new Set(['list', 'get', 'availability', 'preview'])
export function handleComposition(db: Database, key: string, action: string, params: Row, data: Row) {
  const list = db.tables[key]
  if (action === 'list') return list.map(row => view(db, key, row as Composition))
    .sort((a, b) => b.id - a.id)
  if (key === BUNDLE && action === 'preview') {
    const sku = skuById(db, data.skuId, true)
    return bundleAvailability(db, sku.id, data.warehouseId, components(db, sku.id, data.items), 'enabled')
  }
  const existing = list.find(row => row.id === Number(params.id))
  if (action !== 'create' && !existing) throw new Error('找不到该记录，请刷新后重试。')
  if (action === 'get') return view(db, key, existing as Composition)

  if (key === BUNDLE) {
    if (action === 'availability') return bundleAvailability(db, existing!.skuId, params.warehouseId, existing!.items, existing!.status)
    if (action === 'disable') { existing!.status = 'disabled'; return existing!.id }
    if (action === 'delete') {
      if (existing!.status !== 'disabled' || skuReferenced(db, existing!.skuId, [BUNDLE])) {
        throw new Error('只能删除已停用且无其他业务引用的组合。')
      }
      list.splice(list.indexOf(existing!), 1)
      return true
    }
    if (!['create', 'update', 'enable'].includes(action)) throw new Error('不支持该组合操作。')
    const sku = skuById(db, existing?.skuId ?? data.skuId, true)
    if (!existing && list.some(row => row.skuId === sku.id)) throw new Error('该销售 SKU 已有组合定义。')
    if (!existing && skuReferenced(db, sku.id)) throw new Error('销售 SKU 已有库存或业务引用，请单独建立虚拟组合销售 SKU。')
    if (existing && data.skuId != null && Number(data.skuId) !== existing.skuId) throw new Error('已有组合不能更换销售 SKU。')
    const items = components(db, sku.id, action === 'enable' ? existing!.items : data.items)
    const row: Row = existing ?? { id: db.sequence++, skuId: sku.id, type: 'virtual', status: 'enabled' }
    row.items = items
    if (action === 'enable') row.status = 'enabled'
    else row.remark = String(data.remark ?? '').trim()
    if (!existing) list.push(row)
    return row.id
  }

  if (action === 'retire') {
    if (existing!.status !== 'published') throw new Error('只有已发布 BOM 可以停用。')
    Object.assign(existing!, { status: 'retired', retiredAt: Date.now() })
    return existing!.id
  }
  if (action === 'delete') {
    if (existing!.status !== 'draft') throw new Error('只有草稿 BOM 可以删除，已发布的历史必须保留。')
    list.splice(list.indexOf(existing!), 1)
    return true
  }
  if (!['create', 'update', 'clone', 'publish'].includes(action)) throw new Error('不支持该 BOM 操作。')
  if (['update', 'publish'].includes(action) && existing!.status !== 'draft') {
    throw new Error('已发布或停用的版本不可覆盖，请复制为新版本。')
  }
  if (action === 'clone' && existing!.status === 'draft') throw new Error('请直接编辑草稿。')
  const sku = skuById(db, existing?.skuId ?? data.skuId, true)
  if (isVirtualSalesSku(db, sku.id)) throw new Error('虚拟组合销售 SKU 不能作为制造 BOM 成品。')
  if (existing && data.skuId != null && Number(data.skuId) !== existing.skuId) throw new Error('已有 BOM 不能更换成品 SKU。')
  const items = components(db, sku.id, ['clone', 'publish'].includes(action) ? existing!.items : data.items)
  const creating = action === 'create' || action === 'clone'
  if (creating && list.some(row => row.skuId === sku.id && row.status === 'draft')) throw new Error('该成品已有草稿，请先处理现有草稿。')
  ensureAcyclic(db, { id: creating ? undefined : existing!.id, skuId: sku.id, items }, action === 'publish')
  if (creating) {
    const version = Math.max(0, ...list.filter(row => row.skuId === sku.id).map(row => row.version)) + 1
    const row = { id: db.sequence++, skuId: sku.id, version, status: 'draft', items,
      remark: String(action === 'clone' ? existing!.remark : data.remark ?? '').trim(), createTime: Date.now() }
    list.push(row)
    return row.id
  }
  if (action === 'publish') {
    const publishedAt = Date.now()
    for (const row of list.filter(row => row.skuId === sku.id && row.status === 'published')) {
      Object.assign(row, { status: 'retired', retiredAt: publishedAt })
    }
    Object.assign(existing!, { status: 'published', publishedAt })
  } else Object.assign(existing!, { items, remark: String(data.remark ?? '').trim() })
  return existing!.id
}
