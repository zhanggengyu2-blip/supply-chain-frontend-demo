import { ensureLocation, skuById } from './master-data.ts'
import type { Database, Row } from './seed.ts'

export interface Goods {
  skuId: number
  bin: string
  quantity: number
  locationId?: number
  allocationId?: number
}
export interface BinStock extends Goods {
  warehouseId: number
  quarantined?: boolean
}
export const records = (db: Database, key: string): Row[] => db.tables[key] || (db.tables[key] = [])
export const rows = (db: Database, key: string): Row[] => db.tables[key] || []
export const total = (goods: Goods[], skuId: number) =>
  goods.filter(x => x.skuId === skuId).reduce((sum, x) => sum + x.quantity, 0)
export const physical = (db: Database, warehouseId: number, skuId: number) =>
  rows(db, 'wms/inventory').find(x => x.warehouseId === warehouseId && x.skuId === skuId)?.quantity || 0
export const activeTasks = (db: Database, warehouseId: number) =>
  rows(db, 'wms/shipment-order').filter(x => x.warehouseId === warehouseId && x.status === 0 && x.omsOrderId)
export const binsFor = (db: Database, warehouseId: number, skuId: number) =>
  (rows(db, 'wms/bin-stock') as BinStock[]).filter(x => x.warehouseId === warehouseId && x.skuId === skuId)
export const isolatedFor = (db: Database, warehouseId: number, skuId: number) =>
  rows(db, 'wms/isolation').filter(x => x.warehouseId === warehouseId && x.skuId === skuId && x.status === 'held')

export function binReservations(db: Database, warehouseId: number, skuId: number, bin: string, exceptTaskId?: number) {
  return activeTasks(db, warehouseId).filter(x => x.id !== exceptTaskId)
    .flatMap(x => (x.work?.reserved || []) as Goods[])
    .filter(x => x.skuId === skuId && x.bin === bin)
    .reduce((sum, x) => sum + x.quantity, 0)
}

export function inventoryBuckets(db: Database, warehouseId: number, skuId: number, exceptOrderId?: number) {
  const tasks = activeTasks(db, warehouseId).filter(x => x.omsOrderId !== exceptOrderId)
  const reserved = tasks.reduce((sum, x) => sum + (x.work
    ? total(x.work.reserved, skuId)
    : (x.details || []).filter((d: Row) => d.skuId === skuId).reduce((n: number, d: Row) => n + Number(d.quantity), 0)), 0)
  const picked = tasks.reduce((sum, x) => sum + (x.work ? total(x.work.picked, skuId) : 0), 0)
  const holds = isolatedFor(db, warehouseId, skuId)
  const isolated = holds.reduce((sum, x) => sum + x.quantity, 0)
  const damaged = holds.filter(x => x.kind === 'damaged').reduce((sum, x) => sum + x.quantity, 0)
  const restricted = binsFor(db, warehouseId, skuId).filter(x => x.quarantined)
    .reduce((sum, x) => sum + Math.max(0, x.quantity - binReservations(db, warehouseId, skuId, x.bin)), 0)
  const quantity = physical(db, warehouseId, skuId)
  return { physical: quantity, reserved, picked, isolated, damaged, restricted, available: quantity - reserved - picked - isolated - restricted }
}

export function ensureBins(db: Database, warehouseId: number, skuId: number): BinStock[] {
  const bins = binsFor(db, warehouseId, skuId)
  if (bins.length) return bins
  const quantity = physical(db, warehouseId, skuId)
  // 已有仓级库存进入货位作业时，由本地规则分为主拣区及备拣区。
  const locations = rows(db, 'wms/location').filter(x => x.warehouseId === warehouseId)
    .sort((a,b) => a.code.localeCompare(b.code)).slice(0,2)
  if (!locations.length) locations.push(ensureLocation(db, warehouseId, 'A-01'), ensureLocation(db, warehouseId, 'B-02'))
  const primary = locations.length === 1 ? quantity : Math.ceil(quantity * 0.6)
  const initial = locations.map((location,index) => ({
    warehouseId, skuId, bin: location.code, locationId: location.id, quantity:index ? quantity - primary : primary
  }))
  records(db, 'wms/bin-stock').push(...initial)
  return initial
}

export function getBin(db: Database, warehouseId: number, skuId: number, code: string) {
  const bin = ensureBins(db, warehouseId, skuId).find(x => x.bin === code)
  if (!bin || bin.locationId !== ensureLocation(db, warehouseId, code).id) throw new Error('货位与商品不匹配或货位引用待修复。')
  return bin
}

export function stockEvent(db: Database, task: Row, skuId: number, quantity: number, from: string, to: string, action: string, linkedNo?: string, locationId?: number) {
  const id = db.sequence++
  records(db, 'wms/stock-state-log').unshift({
    id, no: `ST-${id}`, taskId: task.id, taskNo: task.no, orderId: task.omsOrderId,
    warehouseId: task.warehouseId, skuId, quantity, from, to, action, linkedNo, locationId,
    time: Date.now(), operator: ['预占', '释放预占'].includes(action) ? '库存服务' : '仓储作业岗'
  })
}

export function reserveGoods(db: Database, task: Row, skuId: number, quantity: number, excludedBin?: string, linkedNo?: string) {
  skuById(db, skuId)
  let remaining = Math.min(quantity, Math.max(0, inventoryBuckets(db, task.warehouseId, skuId).available))
  const result: Goods[] = []
  for (const bin of ensureBins(db, task.warehouseId, skuId)) {
    if (!remaining) break
    if (bin.quarantined || bin.bin === excludedBin) continue
    const free = Math.max(0, bin.quantity - binReservations(db, task.warehouseId, skuId, bin.bin))
    const reserved = Math.min(free, remaining)
    if (!reserved) continue
    const line = { allocationId: db.sequence++, skuId, bin: bin.bin, locationId: bin.locationId, quantity: reserved }
    task.work.reserved.push(line)
    result.push(line)
    remaining -= reserved
    stockEvent(db, task, skuId, reserved, `可用·${bin.bin}`, '预占待拣', '预占', linkedNo, bin.locationId)
  }
  return result
}

export function takeReserved(db: Database, task: Row, line: Goods, quantity: number, linkedNo?: string, allowQuarantined = false) {
  const bin = getBin(db, task.warehouseId, line.skuId, line.bin)
  if ((!allowQuarantined && bin.quarantined) || quantity > line.quantity || quantity > bin.quantity) {
    throw new Error('货位库存待核查或数量不足，请先上报差异。')
  }
  if (!quantity) return
  line.quantity -= quantity
  bin.quantity -= quantity
  task.work.picked.push({ skuId: line.skuId, bin: line.bin, locationId: bin.locationId, quantity })
  stockEvent(db, task, line.skuId, quantity, `预占待拣·${line.bin}`, `已拣·${task.work.container}`, '拣货确认', linkedNo, bin.locationId)
}

export function releaseReserved(db: Database, task: Row, line: Goods, linkedNo?: string) {
  if (!line.quantity) return
  const bin = getBin(db, task.warehouseId, line.skuId, line.bin)
  stockEvent(db, task, line.skuId, line.quantity, '预占待拣', `${bin.quarantined ? '待核查' : '可用'}·${line.bin}`, '释放预占', linkedNo, bin.locationId)
  line.quantity = 0
}

export function returnPicked(db: Database, task: Row, linkedNo: string) {
  for (const line of task.work.picked as Goods[]) {
    const bin = getBin(db, task.warehouseId, line.skuId, line.bin)
    bin.quantity += line.quantity
    stockEvent(db, task, line.skuId, line.quantity, `已拣·${task.work.container}`, `${bin.quarantined ? '待核查' : '可用'}·${line.bin}`, '退拣回库', linkedNo, bin.locationId)
  }
  task.work.picked = []
}

export function moveGenericBins(db: Database, warehouseId: number, skuId: number, delta: number) {
  const bins = binsFor(db, warehouseId, skuId)
  if (!bins.length || !delta) return
  if (delta > 0) {
    const bin = bins.find(x => x.bin === 'B-02' && !x.quarantined) || bins.find(x => !x.quarantined)
    if (bin) bin.quantity += delta
    else {
      let index = 1
      while (bins.some(x => x.bin === `R-${index}`)) index++
      const location = ensureLocation(db, warehouseId, `R-${index}`)
      records(db, 'wms/bin-stock').push({ warehouseId, skuId, bin: location.code, locationId: location.id, quantity: delta })
    }
    return
  }
  let remaining = -delta
  for (const bin of bins.filter(x => !x.quarantined)) {
    const quantity = Math.min(remaining, bin.quantity - binReservations(db, warehouseId, skuId, bin.bin))
    if (quantity > 0) {
      bin.quantity -= quantity
      remaining -= quantity
    }
    if (!remaining) return
  }
  throw new Error('货位可用库存不足，请核查库存明细。')
}

export function adjustPhysical(db: Database, document: Row, delta: number, reason: string, sourceDocumentType: string) {
  const stock = records(db, 'wms/inventory').find(x => x.warehouseId === document.warehouseId && x.skuId === document.skuId)
  if (!stock || stock.quantity + delta < 0) throw new Error('库存调整数量无效。')
  const before = stock.quantity
  stock.quantity += delta
  records(db, 'wms/inventory-history').unshift({
    id: db.sequence++, warehouseId: document.warehouseId, skuId: document.skuId, itemId: document.skuId, locationId: document.locationId,
    quantity: delta, beforeQuantity: before, afterQuantity: stock.quantity,
    orderId: document.id, orderNo: document.no, orderType: 4, sourceDocumentType, remark: reason, createTime: Date.now()
  })
}
