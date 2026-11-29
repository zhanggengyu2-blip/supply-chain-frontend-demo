import { ensureLocation } from './master-data.ts'
import type { Database, Row } from './seed.ts'
import { assertSourceReady } from './order-origin.ts'
import {
  type Goods, records, rows, total, inventoryBuckets, getBin, reserveGoods,
  takeReserved, releaseReserved, returnPicked, stockEvent, adjustPhysical, binReservations
} from './fulfillment-stock.ts'

type OrderAction = (db: Database, action: string, params: Row, data: Row) => any
const hour = 3600000
const minute = 60000
const final = ['completed', 'cancelled']
export const CASES: Record<string, string> = {
  A1: '跨仓换仓', A3: '货位短拣', A4: '客户取消与截单',
  A5: '出库时效', A6: '复核差异', A7: '状态回传'
}
export const WORK_STAGE: Record<string, string> = {
  awaiting: '待仓库接单', ready: '待拣货', picking: '拣货中', short: '短拣待处理',
  review: '待复核', recheck: '复核异常', verified: '复核通过', packed: '已打包待出库',
  returning: '待退拣回库', shipped: '已出库', handed: '已交接', cancelled: '已截停'
}
export const CANCEL_STATE: Record<string, string> = {
  requested: '取消申请', processing: '截单处理中', succeeded: '截单成功', failed: '截单失败', rejected: '申请未通过'
}

function find(db: Database, key: string, id: unknown) {
  const row = rows(db, key).find(x => x.id === Number(id))
  if (!row) throw new Error('关联记录不存在，请刷新后重试。')
  return row
}
function document(db: Database, key: string, prefix: string, data: Row): Row {
  const id = db.sequence++
  const row = { id, no: `${prefix}-${id}`, createTime: Date.now(), ...data }
  records(db, key).unshift(row)
  return row
}
function log(order: Row, text: string, operator = '订单运营') {
  order.history.push({ time: Date.now(), text, operator })
  order.updateTime = Date.now()
}
export function grouped(items: Row[], skuKey = 'skuId', quantityKey = 'quantity') {
  const result = new Map<number, number>()
  for (const line of items) {
    const sku = Number(line[skuKey])
    result.set(sku, (result.get(sku) || 0) + Number(line[quantityKey]))
  }
  return [...result].sort((a, b) => a[0] - b[0])
}
const signature = (items: Row[]) => JSON.stringify(grouped(items))
function requiredText(value: unknown, message = '请填写原因。') {
  const text = String(value || '').trim()
  if (!text) throw new Error(message)
  return text
}
function units(value: unknown, max: number, minimum = 1) {
  const number = Number(value)
  if (value === '' || value == null || !Number.isSafeInteger(number) || number < minimum || number > max) {
    throw new Error(`数量必须是 ${minimum} 至 ${max} 的整数。`)
  }
  return number
}
function linkedTask(db: Database, order: Row) {
  const task = find(db, 'wms/shipment-order', order.taskId)
  if (task.omsOrderId !== order.id) throw new Error('订单与出库单关联不一致。')
  return task
}
function exception(db: Database, order: Row, type: string, note: string, owner: string, task?: Row, extra: Row = {}) {
  const row = document(db, 'oms/exception', 'EX', {
    orderId: order.id, type, note, owner, status: 'open', result: '',
    warehouseId: task?.warehouseId, shipmentId: task?.id, fulfillmentId: task?.fulfillmentId,
    sourceSystem: owner === '订单运营' ? 'OMS' : 'WMS', progress: '待处理', ...extra
  })
  log(order, `${row.no} ${note}`, owner)
  return row
}
function close(record: Row, result: string) {
  Object.assign(record, { status: 'resolved', progress: '已关闭', result, resolvedTime: Date.now() })
}
const openFor = (db: Database, order: Row, type: string) =>
  rows(db, 'oms/exception').filter(x => x.orderId === order.id && x.type === type && x.status === 'open')

function assignStage(db: Database, task: Row, stage: string) {
  task.work.stage = stage
  task.updateTime = Date.now()
  const fulfillment = find(db, 'oms/fulfillment', task.fulfillmentId)
  fulfillment.status = stage
  if (!['shipped','handed'].includes(stage)) fulfillment.omsStatus = stage
  if (stage === 'review') task.omsStage = 'picked'
  if (['verified', 'packed'].includes(stage)) task.omsStage = 'verified'
  if (['shipped', 'handed'].includes(stage)) task.omsStage = 'shipped'
}
const shippingHours: Record<string, number> = { taobao: 24, jd: 18, douyin: 16, pdd: 24 }
export const promisedAt = (order: Row): number =>
  order.promiseAt || order.createTime + (shippingHours[order.platform] || 24) * hour
const policy = (warehouseId: number) => ({
  workMinutes: warehouseId === 1 ? 40 : warehouseId === 2 ? 55 : 70,
  transitMinutes: warehouseId === 1 ? 600 : warehouseId === 2 ? 780 : 950,
  cutoffMinutes: warehouseId === 1 ? 45 : 60,
  cost: warehouseId === 1 ? 10 : warehouseId === 2 ? 18 : 26
})
export const warehouseDeadline = (order: Row, warehouseId: number): number =>
  order.internalDeadline || Math.min(order.dueTime || Infinity, promisedAt(order) - policy(warehouseId).cutoffMinutes * minute)

export function candidateWarehouses(db: Database, order: Row, primaryId: number) {
  const now = Date.now()
  const minMargin = order.minMargin ?? 5
  const maxExtra = order.maxExtraFreight ?? 10
  const cogs = order.items.reduce((sum: number, item: Row) => {
    const product = find(db, 'erp/product', item.skuId)
    return sum + item.quantity * Number(product.purchasePrice || 0)
  }, 0)
  return rows(db, 'erp/warehouse').map(warehouse => {
    const route = policy(warehouse.id)
    const inventory = grouped(order.items).map(([skuId, quantity]) => ({
      skuId, quantity, available: Math.max(0, inventoryBuckets(db, warehouse.id, skuId, order.id).available)
    }))
    const extra = route.cost - policy(primaryId).cost
    const margin = Math.round((order.totalPrice - cogs - route.cost) * 100) / 100
    const deadline = warehouseDeadline(order, warehouse.id)
    const readyAt = now + route.workMinutes * minute
    const arrivalAt = readyAt + route.transitMinutes * minute
    const coverage = warehouse.id !== 3 || order.address?.province !== '海南省'
    const reasons: string[] = []
    if (inventory.some(x => x.available < x.quantity)) reasons.push('可用库存不足')
    if (warehouse.status !== 0 || warehouse.capacityAvailable === false) reasons.push('仓库作业能力不足')
    if (!coverage || warehouse.carrierAvailable === false) reasons.push('配送区域或承运能力不符')
    if (readyAt > deadline || arrivalAt > (order.deliveryPromiseAt || promisedAt(order) + 24 * hour)) reasons.push('无法满足承诺时效')
    const eligible = !reasons.length
    if (extra > maxExtra) reasons.push(`额外运费超过 ¥${maxExtra}`)
    if (margin < minMargin) reasons.push(`履约贡献低于 ¥${minMargin}`)
    return { warehouseId: warehouse.id, name: warehouse.name, inventory, extra, margin, deadline, readyAt, arrivalAt,
      cost: route.cost, eligible, automatic: !reasons.length, reasons }
  }).sort((a, b) => a.cost - b.cost || a.warehouseId - b.warehouseId)
}

export function startDetailedWork(db: Database, order: Row, task: Row) {
  if (task.work) return task
  if (task.status !== 0 || task.omsStage !== 'released' || order.status !== 'fulfilling' || task.omsBlocked) {
    throw new Error('仅未拣货且未暂停的任务可以启用货位作业。')
  }
  assertSourceReady(db, order)
  const fulfillment = document(db, 'oms/fulfillment', 'FH', {
    orderId: order.id, erpOrderId: order.erpOrderId, warehouseId: task.warehouseId, shipmentId: task.id,
    items: order.items.map((x: Row) => ({ skuId: x.skuId, quantity: x.quantity })), status: 'awaiting', omsStatus: 'awaiting'
  })
  task.work = { stage: 'awaiting', container: `BOX-${task.id}`, picked: [], reserved: [], mode: 'single' }
  task.fulfillmentId = fulfillment.id
  order.fulfillmentId = fulfillment.id
  order.internalDeadline = warehouseDeadline(order, task.warehouseId)
  task.internalDeadline = order.internalDeadline
  order.promiseAt = promisedAt(order)
  for (const [sku, qty] of grouped(task.details)) {
    if (total(reserveGoods(db, task, sku, qty, undefined, fulfillment.no), sku) !== qty) {
      throw new Error('货位预占失败，未下发任务。')
    }
  }
  log(order, `${fulfillment.no} 已预占，等待仓库接单`)
  return task
}

function activeWork(db: Database, order: Row) {
  const task = linkedTask(db, order)
  if (!task.work || task.status !== 0) throw new Error('当前出库单不可作业。')
  return task
}
const pendingCancel = (order: Row) => ['requested', 'processing'].includes(order.cancellation?.status)
function permitWork(db: Database, order: Row, picking = false) {
  if (pendingCancel(order)) {
    if (!picking || order.cancellation.status !== 'processing') throw new Error('订单待截单，请在复核节点核验并处理。')
    // 已开始的原拣货允许继续至复核节点。补拣及任何出库均仍被拦截。
    if (order.status !== 'fulfilling') throw new Error('存在待处理仓储异常。')
    return
  }
  assertSourceReady(db, order)
  if (final.includes(order.status) || order.status === 'intercepted') throw new Error('订单已结束。')
}

function addPick(db: Database, task: Row, picks: Goods[], exceptionId?: number) {
  return document(db, 'wms/picking-task', exceptionId ? 'BP' : 'PK', {
    taskId: task.id, orderId: task.omsOrderId, warehouseId: task.warehouseId, waveId: task.work.waveId,
    type: exceptionId ? 'supplement' : 'original', exceptionId, status: 'pending',
    lines: picks.map(x => ({ ...x, actual: 0 }))
  })
}
function originalPick(db: Database, task: Row) {
  return rows(db, 'wms/picking-task').find(x => x.taskId === task.id && x.type === 'original' && x.status !== 'void')
}
function activeWave(db: Database, task: Row) {
  return task.work.waveId ? find(db, 'wms/wave', task.work.waveId) : undefined
}
function updateWave(db: Database, task: Row) {
  const wave = activeWave(db, task)
  if (!wave) return
  const members = wave.taskIds.map((id: number) => find(db, 'wms/shipment-order', id))
  if (members.every((member: Row) => member.status === 5 || originalPick(db, member)?.status === 'done')) {
    wave.status = 'done'
    wave.finishedAt = Date.now()
  }
}
function stageAfterPicking(db: Database, order: Row, task: Row) {
  updateWave(db, task)
  if (grouped(task.details).every(([sku, quantity]) => total(task.work.picked, sku) === quantity)) {
    assignStage(db, task, 'review')
    if (!pendingCancel(order)) {
      task.omsBlocked = false
      order.status = 'fulfilling'
    }
    for (const record of openFor(db, order, 'pick_short')) {
      close(record, '受影响订单已补足，原货位核查独立跟踪。')
    }
  }
}
function remainingLine(task: Row, allocationId: number): Goods {
  const line = (task.work.reserved as Goods[]).find(x => x.allocationId === allocationId && x.quantity > 0)
  if (!line) throw new Error('未找到该商品的待拣货位分配。')
  return line
}
function openCount(db: Database, task: Row, line: Goods, record: Row) {
  const bin = getBin(db, task.warehouseId, line.skuId, line.bin)
  bin.quarantined = true
  const existing = rows(db, 'wms/bin-check').find(x => x.status === 'pending' && x.warehouseId === task.warehouseId && x.skuId === line.skuId && x.bin === line.bin)
  const check = existing || document(db, 'wms/bin-check', 'HC', {
    orderId: task.omsOrderId, taskId: task.id, warehouseId: task.warehouseId, skuId: line.skuId, bin: line.bin,
    bookQuantity: bin.quantity, status: 'pending', exceptionIds: []
  })
  check.exceptionIds.push(record.id)
  record.checkNo = check.no
  return check
}
function planSupplement(db: Database, task: Row, record: Row) {
  const pending = rows(db, 'wms/picking-task').some(x => x.exceptionId === record.id && x.status === 'pending')
  if (pending) throw new Error('已有待执行补拣任务。')
  const remaining = record.quantity - (record.recovered || 0)
  const picks = reserveGoods(db, task, record.skuId, remaining, record.excludeBin, record.no)
  if (!picks.length) {
    record.owner = '订单运营'
    record.progress = '待 OMS 决策'
    return
  }
  const pick = addPick(db, task, picks, record.id)
  record.supplementNo = pick.no
  record.progress = total(picks, record.skuId) < remaining ? '部分可补，余量待协调' : '待补拣'
}
function recordShort(db: Database, order: Row, task: Row, pick: Row, line: Goods, actual: number) {
  const expected = line.quantity
  takeReserved(db, task, line, actual, pick.no, true)
  const record = exception(db, order, 'pick_short', `${line.bin} 应拣 ${expected}，实拣 ${actual}`, '仓库主管', task, {
    skuId: line.skuId, bin: line.bin, expected, actual, quantity: expected - actual, excludeBin: line.bin, pickingNo: pick.no
  })
  openCount(db, task, line, record)
  releaseReserved(db, task, line, record.no)
  stockEvent(db, task, line.skuId, expected - actual, `账面·${line.bin}`, '待核查', '货位差异登记', record.checkNo, line.locationId)
  assignStage(db, task, 'short')
  order.status = 'exception'
  task.omsBlocked = true
  return record
}
function scan(task: Row, order: Row, value: unknown) {
  if (![task.work.container, order.no].includes(String(value || '').trim())) throw new Error('请扫描当前订单号或对应容器号。')
}
function quantityReview(db: Database, order: Row, task: Row) {
  return grouped(task.details).every(([skuId, quantity]) => total(task.work.picked, skuId) === quantity)
}

function persistCancellation(db: Database, order: Row) {
  Object.assign(find(db, 'oms/cancellation', order.cancellation.id), order.cancellation)
}
function finishCancellation(db: Database, order: Row, task?: Row) {
  const request = order.cancellation
  if (task?.work) {
    if (task.work.picked.length) throw new Error('已拣商品须扫描退拣回库。')
    for (const line of task.work.reserved as Goods[]) releaseReserved(db, task, line, request.no)
    const wave = activeWave(db, task)
    if (wave?.status === 'ready') {
      wave.taskIds = wave.taskIds.filter((id: number) => id !== task.id)
      wave.plans = wave.plans.filter((plan: Row) => plan.taskId !== task.id)
      if (!wave.taskIds.length) wave.status = 'void'
    }
    for (const pick of rows(db, 'wms/picking-task').filter(x => x.taskId === task.id && x.status === 'pending')) pick.status = 'void'
    assignStage(db, task, 'cancelled')
  }
  if (task) {
    task.status = 5
    task.omsBlocked = true
    if(task.work && activeWave(db,task)?.status==='started')updateWave(db,task)
  }
  request.status = 'succeeded'
  request.finishedAt = Date.now()
  persistCancellation(db, order)
  order.status = 'cancelled'
  order.cancelReason = request.note
  if (order.erpOrderId) {
    const erp = find(db, 'erp/sale-order', order.erpOrderId)
    Object.assign(erp, { omsCancelled: true, remarksBeforeCancel: erp.remark, remark: `截单成功：${request.note}`, status: 10 })
  }
  for (const record of rows(db, 'oms/exception').filter(x => x.orderId === order.id && x.status === 'open')) {
    close(record, '已按截单回执终止履约，库存核查与残次事项独立保留。')
  }
  log(order, `${request.no} 截单成功，确认不再发货`, '仓库主管')
}
function requestCancel(db: Database, order: Row, note: string) {
  if (order.status === 'cancelled' || pendingCancel(order)) throw new Error('已有取消记录正在处理或已成功。')
  const task = order.taskId ? linkedTask(db, order) : undefined
  const record = exception(db, order, 'cancel_request', note, '订单运营', task)
  const request = document(db, 'oms/cancellation', 'JD', {
    orderId: order.id, shipmentId: task?.id, exceptionId: record.id, note, status: 'requested',
    stageAtRequest: task?.work?.stage || task?.omsStage || '未下发'
  })
  order.cancellation = request
  return request
}
function confirmCancel(db: Database, order: Row) {
  const request = order.cancellation
  if (request?.status !== 'requested') throw new Error('没有待确认的取消申请。')
  const task = order.taskId ? linkedTask(db, order) : undefined
  const record = find(db, 'oms/exception', request.exceptionId)
  if (task?.status === 4 || order.status === 'completed') {
    request.status = 'failed'
    request.followUp = task?.work?.stage === 'handed' ? '待物流拦截' : '待核实已出库实物交接'
    persistCancellation(db, order)
    record.progress = request.followUp
    log(order, `${request.no} 仓内截单失败，${request.followUp}`)
    return request
  }
  if (task && !task.work && ['picked','verified'].includes(task.omsStage)) {
    const oldStage = task.omsStage
    task.omsStage = 'released'
    startDetailedWork(db, order, task)
    const pick = addPick(db, task, task.work.reserved)
    for (const line of pick.lines) {
      takeReserved(db, task, remainingLine(task, line.allocationId), line.quantity, pick.no)
      Object.assign(line, { actual: line.quantity, confirmedAt: Date.now() })
    }
    pick.status = 'done'
    assignStage(db, task, oldStage === 'verified' ? 'verified' : 'review')
  }
  const stage = task?.work?.stage
  const canStop = !task || (!task.work && task.omsStage === 'released')
    || (['awaiting', 'ready'].includes(stage) && activeWave(db, task)?.status !== 'started')
  if (canStop) finishCancellation(db, order, task)
  else {
    request.status = 'processing'
    persistCancellation(db, order)
    record.progress = '待仓库扫码拦截'
    record.owner = '复核岗'
    log(order, `${request.no} 已下达截单，请在复核或最终出库节点核验`)
  }
  return request
}
export function cancelDetailedFromSource(db: Database, order: Row, note: string) {
  if (!pendingCancel(order)) requestCancel(db, order, note)
  if (order.cancellation.status === 'requested') confirmCancel(db, order)
}
export function guardDetailedShipment(db: Database, order: Row, task: Row) {
  if (pendingCancel(order)) throw new Error('存在取消申请或待截单指令，禁止出库。')
  if (task.id !== order.taskId) throw new Error('此出库单已非当前履约任务。')
  if (!task.work) return
  if (task.work.stage !== 'packed' || !quantityReview(db, order, task)
    || task.work.reserved.some((line: Goods) => line.quantity > 0)
    || openFor(db, order, 'review_difference').length || openFor(db, order, 'pick_short').length) {
    throw new Error('需完成差异处理、全量复核及打包，才允许出库。')
  }
}
export function recordShipmentFact(db: Database, order: Row, task: Row) {
  if (!task.work) return false
  assignStage(db, task, 'shipped')
  const fact = document(db, 'wms/shipment-event', 'OUT', {
    orderId: order.id, shipmentId: task.id, fulfillmentId: task.fulfillmentId, erpOrderId: order.erpOrderId,
    warehouseId: task.warehouseId, items: task.details.map((x: Row) => ({ skuId: x.skuId, quantity: x.quantity })),
    version: 1, status: order.caseKey === 'A7' ? 'failed' : 'applied', attempts: 1, shippedAt: Date.now(),
    logs: [{ time: Date.now(), result: order.caseKey === 'A7' ? '出库回传失败，等待状态核对' : '状态已回传' }]
  })
  stockEventForShipment(db, task, fact.no)
  task.work.picked = []
  task.shipmentEventId = fact.id
  order.wmsShippedAt = fact.shippedAt
  if (fact.status === 'applied') {
    order.appliedShipmentEventId = fact.id
    find(db, 'oms/fulfillment', task.fulfillmentId).omsStatus = 'completed'
  }
  completeTiming(db, order, fact.shippedAt)
  if (fact.status === 'failed') {
    exception(db, order, 'sync_failure', 'WMS 已出库，OMS 尚未收到出库回执', '订单运营', task, {
      eventId: fact.id, progress: '待补偿核对', sourceSystem: 'WMS'
    })
    log(order, `${fact.no} 出库回传失败，实物与 ERP 已记账`, '仓库出库岗')
    return true
  }
  return false
}

function stockEventForShipment(db: Database, task: Row, eventNo: string) {
  for (const [skuId, quantity] of grouped(task.details)) {
    stockEvent(db, task, skuId, quantity, '已拣良品', '已出库', '出库记账', eventNo)
  }
}
export function completeTiming(db: Database, order: Row, shippedAt: number) {
  const deadline = warehouseDeadline(order, order.warehouseId)
  order.timingResult = { shippedAt, overdue: shippedAt > deadline, deadline }
  for (const record of openFor(db, order, 'deadline_risk')) {
    close(record, `实际出库${shippedAt > deadline ? '已超过' : '未超过'}仓内截止。${record.notification || ''}`)
  }
}
function compensate(db: Database, order: Row) {
  const task = linkedTask(db, order)
  const fact = find(db, 'wms/shipment-event', task.shipmentEventId)
  if (fact.status === 'applied' && order.appliedShipmentEventId === fact.id && order.status === 'completed') return fact
  const fulfillment = rows(db, 'oms/fulfillment').find(x => x.id === fact.fulfillmentId)
  const erp = rows(db, 'erp/sale-order').find(x => x.id === fact.erpOrderId)
  const stockLines = rows(db, 'wms/inventory-history').filter(x => x.orderId === task.id && x.orderType === 2)
  const stockSignature = JSON.stringify(grouped(stockLines.map(x => ({ ...x, quantity: -x.quantity }))))
  const valid = task.status === 4 && ['shipped', 'handed'].includes(task.work.stage)
    && order.status === 'fulfilling' && !pendingCancel(order) && !order.appliedShipmentEventId
    && fact.version === 1 && task.fulfillmentId === order.fulfillmentId && task.fulfillmentId === fact.fulfillmentId
    && fact.shipmentId === task.id && fact.orderId === order.id && fact.warehouseId === task.warehouseId
    && !!fulfillment && !!erp && fulfillment.shipmentId === task.id && fulfillment?.orderId === order.id && fulfillment?.warehouseId === task.warehouseId
    && fulfillment?.erpOrderId === erp?.id && erp?.id === order.erpOrderId && erp?.omsOrderId === order.id
    && signature(task.details) === signature(fact.items) && signature(fact.items) === signature(order.items)
    && signature(fact.items) === signature(fulfillment.items) && signature(fact.items) === stockSignature
    && JSON.stringify(grouped(erp.items, 'productId', 'outCount')) === signature(fact.items)
  fact.attempts++
  const logEntry = { time: Date.now(), result: valid ? '核对通过，仅补偿 OMS 状态' : '单据、版本或数量冲突，转人工核查' }
  fact.logs.push(logEntry)
  log(order, `${fact.no} ${logEntry.result}`, '同步服务')
  const records = openFor(db, order, 'sync_failure')
  if (!valid) {
    fact.status = 'manual'
    records.forEach(x => { x.progress = '待人工核查'; x.result = logEntry.result })
    return fact
  }
  Object.assign(order, { status: 'completed', completedTime: fact.shippedAt, appliedShipmentEventId: fact.id })
  fact.status = 'applied'
  fulfillment.omsStatus = 'completed'
  records.forEach(x => close(x, logEntry.result))
  return fact
}

function seedCase(db: Database, key: string, legacy: OrderAction) {
  if (!CASES[key]) throw new Error('请选择有效的业务场景。')
  const existing = rows(db, 'oms/order').find(x => x.caseKey === key)
  if (existing) return { orderId: existing.id }
  for (const warehouseId of [1, 2, 3]) find(db, 'erp/warehouse', warehouseId)
  const stock = key === 'A1' ? [5, 20, 3] : key === 'A6' ? [10, 0, 0] : [30, 18, 0]
  const product = document(db, 'erp/product', 'SP', {
    name: { A1: '陶瓷餐具套装', A3: '折叠收纳篮', A4: '防滑衣架', A5: '硅胶锅铲', A6: '苹果', A7: '棉麻桌布' }[key],
    status: 0, categoryId: 1, unitId: 1, purchasePrice: 12, salePrice: 40, caseKey: key
  })
  product.barCode = `BC-${product.id}`
  product.skuCode = `SKU-${product.id}`
  product.standard = '标准款'
  stock.forEach((qty, i) => {
    if (!qty) return
    const opening = document(db, 'wms/inventory', 'KC', { warehouseId: i + 1, skuId: product.id, itemId: product.id, quantity: qty })
    document(db, 'wms/inventory-history', 'LS', { skuId: product.id, itemId: product.id, warehouseId: i + 1,
      quantity: qty, beforeQuantity: 0, afterQuantity: qty, orderId: opening.id, orderNo: opening.no, orderType: 1, remark: '期初库存' })
  })
  if (key === 'A3') {
    records(db, 'wms/bin-stock').push({ warehouseId: 1, skuId: product.id, bin: 'A-01', locationId: ensureLocation(db, 1, 'A-01').id, quantity: 9 },
      { warehouseId: 1, skuId: product.id, bin: 'B-02', locationId: ensureLocation(db, 1, 'B-02').id, quantity: 21 })
  }
  const create = (quantity: number, suffix = '') => {
    const order = legacy(db, 'create', {}, { channel: '直营网店', customerId: 101, items: [{ skuId: product.id, quantity, price: 40 }] })
    Object.assign(order, {
      no: `OMS-${key}${suffix}-${order.id}`, sourceBusinessNo: `OMS-${key}${suffix}-${order.id}`,
      caseGroup: key, promiseAt: Date.now() + (key === 'A5' ? 100 * minute : suffix ? 8 * hour : 12 * hour),
      remark: suffix ? '同波次的正常订单' : CASES[key], preferredWarehouseId: 1
    })
    legacy(db, 'review', { id: order.id }, {})
    return order
  }
  const order = create(['A1', 'A3'].includes(key) ? 7 : 2)
  order.caseKey = key
  if (key === 'A3') order.peerOrderId = create(2, '-B').id
  return { orderId: order.id }
}
function resetCase(db: Database, key: string, legacy: OrderAction) {
  const orders = rows(db, 'oms/order').filter(x => x.caseGroup === key)
  const ids = new Set(orders.map(x => x.id))
  const erpIds = new Set(orders.map(x => x.erpOrderId))
  const tasks = rows(db, 'wms/shipment-order').filter(x => ids.has(x.omsOrderId))
  const taskIds = new Set(tasks.map(x => x.id))
  const skuIds = new Set(rows(db, 'erp/product').filter(x => x.caseKey === key).map(x => x.id))
  const skuUsed = (items: Row[] = []) => items.some(x => skuIds.has(x.productId ?? x.skuId))
  if (rows(db, 'oms/sku-mapping').some(x => skuIds.has(x.skuId))
    || ['erp/bundle', 'erp/bom'].some(name => rows(db, name).some(x => skuIds.has(x.skuId) || skuUsed(x.items)))
    || rows(db, 'oms/order').some(x => !ids.has(x.id) && skuUsed(x.items))
    || ['erp/sale-order', 'erp/purchase-order', 'erp/purchase-in'].some(name => rows(db, name).some(x => !erpIds.has(x.id) && skuUsed(x.items)))
    || ['shipment', 'receipt', 'movement', 'check'].some(type => rows(db, `wms/${type}-order`).some(x => !taskIds.has(x.id) && skuUsed(x.details)))
    || rows(db, 'wms/isolation').some(x => ids.has(x.orderId) && !skuIds.has(x.skuId) && x.status === 'held')
    || rows(db, 'wms/wave').some(x => x.allTaskIds.some((id: number) => taskIds.has(id)) && x.allTaskIds.some((id: number) => !taskIds.has(id)))) {
    throw new Error('场景已与其他业务单据关联，不能单独重置。')
  }
  const remove = (name: string, predicate: (row: Row) => boolean) => {
    db.tables[name] = rows(db, name).filter(row => !predicate(row))
  }
  remove('oms/order', x => ids.has(x.id))
  remove('erp/sale-order', x => erpIds.has(x.id))
  remove('wms/shipment-order', x => taskIds.has(x.id))
  remove('wms/wave', x => x.allTaskIds?.some((id: number) => taskIds.has(id)))
  for (const name of ['oms/exception', 'oms/fulfillment', 'oms/routing', 'oms/cancellation', 'wms/picking-task', 'wms/bin-check',
    'wms/review', 'wms/shipment-event', 'wms/stock-state-log', 'wms/isolation', 'wms/disposition']) {
    remove(name, x => ids.has(x.orderId) || taskIds.has(x.taskId))
  }
  for (const name of ['erp/product', 'wms/item']) remove(name, x => skuIds.has(x.id))
  for (const name of ['wms/inventory', 'wms/inventory-history', 'wms/bin-stock']) remove(name, x => skuIds.has(x.skuId))
  return seedCase(db, key, legacy)
}

export function handleFulfillment(db: Database, action: string, params: Row, data: Row, legacy: OrderAction): any {
  if (action === 'prepare-case') return seedCase(db, String(data.key), legacy)
  if (action === 'reset-case') return resetCase(db, String(data.key), legacy)
  const order = find(db, 'oms/order', params.id)
  if (action === 'route') {
    assertSourceReady(db, order)
    if (order.status !== 'approved' || pendingCancel(order)) throw new Error('仅可对待履约订单执行分仓。')
    const primaryId = Number(data.warehouseId)
    find(db, 'erp/warehouse', primaryId)
    if (data.maxExtraFreight !== undefined) {
      const extra = Number(data.maxExtraFreight)
      if (!Number.isFinite(extra) || extra < 0 || extra > 100000) throw new Error('请输入有效的额外运费容忍额。')
      order.maxExtraFreight = extra
    }
    const candidates = candidateWarehouses(db, order, primaryId)
    const primary = candidates.find(x => x.warehouseId === primaryId)!
    const selected = primary.automatic ? primary : candidates.find(x => x.warehouseId !== primaryId && x.automatic)
    const decision = document(db, 'oms/routing', 'FC', { orderId: order.id, primaryId, candidates, selectedId: selected?.warehouseId })
    if (!primary.automatic) {
      const record = exception(db, order, 'reroute', `${primary.name}：${primary.reasons.join('、')}`, '订单运营', undefined, {
        routingId: decision.id, progress: selected ? '待新仓接单' : '待人工决策'
      })
      decision.exceptionId = record.id
    }
    if (!selected) {
      order.status = 'exception'
      return decision
    }
    order.internalDeadline = selected.deadline
    const result = legacy(db, 'allocate', { id: order.id }, { warehouseId: selected.warehouseId })
    if (!result.ok) throw new Error('候选仓库存已变化，请重新分配。')
    const task = startDetailedWork(db, order, linkedTask(db, order))
    decision.shipmentId = task.id
    log(order, `${decision.no} 选择${selected.name}，额外运费 ¥${Math.max(0, selected.extra)}`)
    return decision
  }
  if (action === 'approve-route') {
    const note = requiredText(data.note, '请填写人工分仓依据。')
    const record = openFor(db, order, 'reroute')[0]
    if (!record || record.progress !== '待人工决策' || pendingCancel(order)) throw new Error('当前没有待审批分仓。')
    const decision = find(db, 'oms/routing', record.routingId)
    const selected = candidateWarehouses(db, order, decision.primaryId).find(x => x.warehouseId === Number(data.warehouseId))
    if (!selected?.eligible) throw new Error('人工分仓仍须符合库存、物流、作业和时效条件。')
    order.status = 'approved'
    order.internalDeadline = selected.deadline
    const result = legacy(db, 'allocate', { id: order.id }, { warehouseId: selected.warehouseId })
    if (!result.ok) throw new Error('候选仓库存已变化。')
    const task = startDetailedWork(db, order, linkedTask(db, order))
    Object.assign(decision, { selectedId: selected.warehouseId, shipmentId: task.id, approvedBy: '订单运营', approvalNote: note })
    record.progress = '待新仓接单'
    log(order, `${decision.no} 人工换仓：${note}`)
    return decision
  }
  if (action === 'request-cancel') return requestCancel(db, order, requiredText(data.note))
  if (action === 'confirm-cancel') return confirmCancel(db, order)
  if (action === 'reject-cancel') {
    if (order.cancellation?.status !== 'requested') throw new Error('只能驳回尚未下达的取消申请。')
    if (order.sourceStatus === 'cancelled') throw new Error('来源已经确认取消，不能驳回。')
    const note = requiredText(data.note)
    order.cancellation.status = 'rejected'
    persistCancellation(db, order)
    close(find(db, 'oms/exception', order.cancellation.exceptionId), note)
    log(order, `取消申请未通过：${note}`)
    return order.cancellation
  }
  if (action === 'carrier-result') {
    const request = order.cancellation
    if (request?.status !== 'failed' || request.result) throw new Error('没有待物流协调的截单失败记录。')
    const task = linkedTask(db, order)
    if (task.work?.stage !== 'handed') throw new Error('请先确认承运交接事实。')
    const note = requiredText(data.note)
    request.result = data.stopped === true ? '承运商已确认拦截，进入退回流程' : '承运商未能拦截，转售后'
    persistCancellation(db, order)
    close(find(db, 'oms/exception', request.exceptionId), `${request.result}：${note}`)
    log(order, `${request.no} ${request.result}：${note}`)
    return request
  }
  if (action === 'compensate') return compensate(db, order)
  if (action === 'sync-investigation') {
    const task = linkedTask(db, order)
    const fact = find(db, 'wms/shipment-event', task.shipmentEventId)
    if (fact.status !== 'manual') throw new Error('当前事件无需人工核查。')
    const note = requiredText(data.note, '请填写单据核查结果及下一步。')
    fact.logs.push({ time: Date.now(), result: '人工核查：' + note })
    for (const record of openFor(db, order, 'sync_failure')) record.result = note
    log(order, `${fact.no} 人工核查：${note}`)
    return fact
  }
  if (action === 'auto-compensate') {
    const task = linkedTask(db, order)
    const fact = rows(db, 'wms/shipment-event').find(x => x.id === task.shipmentEventId)
    if (fact?.status === 'failed' && Date.now() - fact.shippedAt >= 15000) return compensate(db, order)
    return fact
  }
  if (action === 'notify-risk') {
    if (final.includes(order.status) || order.wmsShippedAt) throw new Error('已出库或已取消，不能发送出库风险通知。')
    const deadline = warehouseDeadline(order, order.warehouseId || order.preferredWarehouseId || 1)
    if (deadline - Date.now() > hour) throw new Error('尚未进入一小时预警窗口。')
    if (openFor(db, order, 'deadline_risk').length) throw new Error('运营已有此订单的风险通知。')
    const note = requiredText(data.note, '请填写延误原因及预计处理说明。')
    const record = exception(db, order, 'deadline_risk', note, '订单运营', order.taskId ? linkedTask(db, order) : undefined, {
      progress: '待运营确认', notification: note, stageAtNotice: order.taskId ? linkedTask(db, order).work?.stage : '待分仓',
      deadline, promiseAt: promisedAt(order), sourceSystem: 'WMS'
    })
    return record
  }
  if (action === 'acknowledge-risk') {
    const record = openFor(db, order, 'deadline_risk')[0]
    if (!record || record.progress !== '待运营确认') throw new Error('没有待确认的风险通知。')
    record.progress = '运营已确认，待实际出库'
    record.notification += `｜运营处理：${requiredText(data.note)}`
    log(order, record.notification)
    return record
  }
  if (action === 'handoff') {
    const task = linkedTask(db, order)
    if (task.status !== 4 || task.work?.stage !== 'shipped') throw new Error('仅待交接的已出库单可以确认交接。')
    if (pendingCancel(order)) throw new Error('存在待处理的取消申请。')
    task.work.handoffAt = Date.now()
    task.work.carrier = requiredText(data.carrier, '请填写交接承运商。')
    assignStage(db, task, 'handed')
    log(order, `已交接承运商 ${task.work.carrier}`, '仓库出库岗')
    return task
  }
  if (action === 'count-bin') return countBin(db, order, data)
  if (action === 'dispose') return dispose(db, order, data)
  if (action === 'enable-work') return startDetailedWork(db, order, linkedTask(db, order))
  const task = activeWork(db, order)
  if (action === 'stop-scan') {
    if (order.cancellation?.status !== 'processing') throw new Error('没有已确认的待截单指令。')
    if (task.work.stage === 'picking') throw new Error('原拣货正在执行，请在复核节点扫码截单。')
    scan(task, order, data.scan)
    if (task.work.picked.length) {
      assignStage(db, task, 'returning')
      task.omsBlocked = true
      find(db, 'oms/exception', order.cancellation.exceptionId).progress = '待实物退拣入库'
    } else finishCancellation(db, order, task)
    log(order, 'WMS 扫码确认截停', '复核岗')
    return task
  }
  if (action === 'return-pick') {
    if (task.work.stage !== 'returning' || order.cancellation?.status !== 'processing') throw new Error('出库单未进入退拣回库。')
    scan(task, order, data.scan)
    if (grouped(task.work.picked).reduce((sum, [, qty]) => sum + qty, 0) !== Number(data.quantity)) {
      throw new Error('回库实物数量须与容器内已拣良品一致。')
    }
    returnPicked(db, task, order.cancellation.no)
    finishCancellation(db, order, task)
    return task
  }
  if (action === 'accept') {
    permitWork(db, order)
    if (task.work.stage !== 'awaiting') throw new Error('仓库已接单或任务已结束。')
    assignStage(db, task, 'ready')
    task.work.acceptedAt = Date.now()
    for (const record of openFor(db, order, 'reroute')) close(record, '新仓已接单并确认占用，原仓未继续执行。')
    log(order, `${task.no} 仓库已接单`, '仓库主管')
    return task
  }
  if (action === 'reroute-short') {
    const record = openFor(db, order, 'pick_short').find(x => x.owner === '订单运营')
    if (!record || pendingCancel(order)) throw new Error('没有待 OMS 决策的全仓短拣。')
    const reason = requiredText(data.note, '请填写回库和重新分仓依据。')
    scan(task, order, data.scan)
    if ((task.work.picked as Goods[]).reduce((n, x) => n + x.quantity, 0) !== Number(data.quantity)) {
      throw new Error('请先核对并录入实物退拣数量。')
    }
    returnPicked(db, task, record.no)
    for (const line of task.work.reserved as Goods[]) releaseReserved(db, task, line, record.no)
    for (const pick of rows(db, 'wms/picking-task').filter(x => x.taskId === task.id && x.status === 'pending')) pick.status = 'void'
    task.status = 5
    task.omsBlocked = true
    assignStage(db, task, 'cancelled')
    for (const open of openFor(db, order, 'pick_short')) {
      close(open, `已核实回库、释放占用并转 OMS 重新分仓：${reason}`)
    }
    order.status = 'approved'
    order.preferredWarehouseId = task.warehouseId
    delete order.internalDeadline
    delete order.taskId
    delete order.fulfillmentId
    delete order.warehouseId
    log(order, `${task.no} 原仓已终止，待重新分仓`, '仓库主管')
    return order
  }
  if (action === 'wave') return createWave(db, order, task, data)
  if (action === 'start-pick') return startPick(db, order, task)
  if (action === 'pick-line') return pickLine(db, order, task, data)
  if (action === 'wave-pick') return wavePick(db, order, task, data)
  if (action === 'supplement') return completeSupplement(db, order, task, data)
  if (action === 'replan-supplement') {
    permitWork(db, order)
    const record = find(db, 'oms/exception', data.exceptionId)
    if (record.orderId !== order.id || record.shipmentId !== task.id || record.status !== 'open'
      || !['pick_short', 'review_difference'].includes(record.type)) throw new Error('当前异常不可重新申请补拣。')
    planSupplement(db, task, record)
    return record
  }
  if (action === 'review-issue') return reviewIssue(db, order, task, data)
  if (action === 'verify-scan') return passReview(db, order, task, data)
  if (action === 'pack') {
    permitWork(db, order)
    if (task.work.stage !== 'verified') throw new Error('复核通过后才能确认打包。')
    assignStage(db, task, 'packed')
    log(order, `${task.work.container} 已完成打包`, '打包岗')
    return task
  }
  throw new Error('未知履约操作。')
}

function createWave(db: Database, order: Row, task: Row, data: Row) {
  permitWork(db, order)
  if (task.work.stage !== 'ready' || task.work.waveId) throw new Error('请选择未加入波次且未开始拣货的出库单。')
  if (!['separate', 'aggregate'].includes(data.mode)) throw new Error('请选择边拣边分或先拣后分。')
  const members = [task]
  for (const id of new Set<number>((data.taskIds || []).map(Number))) {
    if (id === task.id) continue
    const candidate = find(db, 'wms/shipment-order', id)
    const otherOrder = find(db, 'oms/order', candidate.omsOrderId)
    permitWork(db, otherOrder)
    if (candidate.status !== 0 || candidate.warehouseId !== task.warehouseId
      || candidate.work?.stage !== 'ready' || candidate.work.waveId) {
      throw new Error('同一波次只能加入同仓且未开始的已接单任务。')
    }
    members.push(candidate)
  }
  const wave = document(db, 'wms/wave', 'WC', {
    warehouseId: task.warehouseId, mode: data.mode, status: 'ready',
    taskIds: members.map(x => x.id), allTaskIds: members.map(x => x.id),
    plans: members.map(x => ({ taskId: x.id, orderId: x.omsOrderId, lines: x.work.reserved.map((line: Goods) => ({ ...line })) }))
  })
  for (const member of members) {
    member.work.waveId = wave.id
    member.work.mode = data.mode
    log(find(db, 'oms/order', member.omsOrderId), `加入波次 ${wave.no}`, '仓库主管')
  }
  return wave
}

function startPick(db: Database, order: Row, task: Row) {
  permitWork(db, order)
  if (task.work.stage !== 'ready') throw new Error('出库单须已接单且未开始拣货。')
  const wave = activeWave(db, task)
  const members = wave?.mode === 'aggregate' ? wave.taskIds.map((id: number) => find(db, 'wms/shipment-order', id)) : [task]
  if (wave && wave.status === 'ready') {
    wave.status = 'started'
    wave.startedAt = Date.now()
  }
  for (const member of members) {
    const memberOrder = find(db, 'oms/order', member.omsOrderId)
    permitWork(db, memberOrder)
    if (member.work.stage !== 'ready') throw new Error('波次内包含不可开始的任务。')
    assignStage(db, member, 'picking')
    addPick(db, member, member.work.reserved.filter((line: Goods) => line.quantity > 0))
    log(memberOrder, `开始拣货，作业容器 ${member.work.container}`, '拣货岗')
  }
  return task
}
function finishOriginalLine(db: Database, order: Row, task: Row, pick: Row, line: Row, actual: number) {
  const reserved = remainingLine(task, line.allocationId)
  const record = actual < reserved.quantity ? recordShort(db, order, task, pick, reserved, actual) : undefined
  if (!record) takeReserved(db, task, reserved, actual, pick.no)
  Object.assign(line, { actual, confirmedAt: Date.now() })
  if (pick.lines.every((x: Row) => x.confirmedAt)) {
    pick.status = 'done'
    pick.finishTime = Date.now()
  }
  stageAfterPicking(db, order, task)
  return record
}
function pickLine(db: Database, order: Row, task: Row, data: Row) {
  permitWork(db, order, true)
  if (!['picking', 'short'].includes(task.work.stage) || task.work.mode === 'aggregate') throw new Error('请按当前波次作业方式提交拣货。')
  if (task.work.mode === 'separate') scan(task, order, data.scan)
  const pick = originalPick(db, task)
  const line = pick?.lines.find((x: Row) => x.allocationId === Number(data.allocationId) && !x.confirmedAt)
  if (!pick || !line) throw new Error('该货位拣货行已提交或不存在。')
  const record = finishOriginalLine(db, order, task, pick, line, units(data.quantity, line.quantity, 0))
  if (record) planSupplement(db, task, record)
  return record || pick
}
function wavePick(db: Database, order: Row, task: Row, data: Row) {
  const wave = activeWave(db, task)
  if (wave?.mode !== 'aggregate' || wave.status !== 'started') throw new Error('当前波次不在汇总拣货阶段。')
  const matches: { task: Row; order: Row; pick: Row; line: Row }[] = []
  for (const id of wave.taskIds) {
    const member = find(db, 'wms/shipment-order', id)
    const parent = find(db, 'oms/order', member.omsOrderId)
    const pick = originalPick(db, member)
    if (!pick || member.status !== 0) continue
    for (const line of pick.lines) {
      if (!line.confirmedAt && line.skuId === Number(data.skuId) && line.bin === data.bin) {
        permitWork(db, parent, true)
        matches.push({ task: member, order: parent, pick, line })
      }
    }
  }
  if (!matches.length) throw new Error('所选汇总行已确认或不存在。')
  matches.sort((a, b) => promisedAt(a.order) - promisedAt(b.order) || a.order.id - b.order.id)
  const expected = matches.reduce((n, x) => n + x.line.quantity, 0)
  let allocatable = units(data.quantity, expected, 0)
  const affected: { task: Row; record: Row }[] = []
  for (const entry of matches) {
    const actual = Math.min(allocatable, entry.line.quantity)
    allocatable -= actual
    const record = finishOriginalLine(db, entry.order, entry.task, entry.pick, entry.line, actual)
    if (record) affected.push({ task: entry.task, record })
  }
  for (const entry of affected) planSupplement(db, entry.task, entry.record)
  wave.history ??= []
  wave.history.push({ time: Date.now(), skuId: Number(data.skuId), bin: data.bin, expected,
    actual: Number(data.quantity), rule: '按承诺发货时间优先，同时间按订单编号', affectedIds: affected.map(x => x.task.omsOrderId) })
  return wave
}
function completeSupplement(db: Database, order: Row, task: Row, data: Row) {
  permitWork(db, order)
  const pick = find(db, 'wms/picking-task', data.pickId)
  if (pick.taskId !== task.id || pick.type !== 'supplement' || pick.status !== 'pending') throw new Error('该补拣任务已完成或不属于当前出库单。')
  const scan = String(data.scan || '').trim()
  if (!pick.lines.some((line: Row) => line.bin === scan && !line.confirmedAt)) throw new Error('请扫描待补拣货位。')
  for (const line of pick.lines.filter((x: Row) => x.bin === scan && !x.confirmedAt)) {
    const reserved = remainingLine(task, line.allocationId)
    takeReserved(db, task, reserved, line.quantity, pick.no)
    Object.assign(line, { actual: line.quantity, confirmedAt: Date.now() })
    const record = find(db, 'oms/exception', pick.exceptionId)
    record.recovered = (record.recovered || 0) + line.quantity
    record.progress = record.recovered >= record.quantity ? '待复核验证' : '待补足余量'
  }
  if (pick.lines.every((line: Row) => line.confirmedAt)) {
    pick.status = 'done'
    pick.finishTime = Date.now()
    const record = find(db, 'oms/exception', pick.exceptionId)
    if (record.recovered < record.quantity) planSupplement(db, task, record)
  }
  stageAfterPicking(db, order, task)
  log(order, `补拣单 ${pick.no} 已确认货位 ${scan}`, '补拣岗')
  return pick
}

function removePicked(db: Database, task: Row, sku: number, quantity: number, kind: string, review: Row) {
  let remaining = quantity
  for (const line of (task.work.picked as Goods[]).filter(x => x.skuId === sku)) {
    if (!remaining) break
    const moved = Math.min(line.quantity, remaining)
    line.quantity -= moved
    remaining -= moved
    const isolation = document(db, 'wms/isolation', 'GL', {
      orderId: task.omsOrderId, taskId: task.id, warehouseId: task.warehouseId, skuId: sku, quantity: moved,
      bin: line.bin, locationId: line.locationId, status: 'held', kind, reviewNo: review.no
    })
    stockEvent(db, task, sku, moved, '已拣', kind === 'damaged' ? '残次隔离' : '实物待核查', '复核隔离', isolation.no, line.locationId)
  }
  task.work.picked = task.work.picked.filter((x: Goods) => x.quantity > 0)
}
function reviewIssue(db: Database, order: Row, task: Row, data: Row) {
  permitWork(db, order)
  if (!['review', 'verified'].includes(task.work.stage)) throw new Error('仅待复核或复核后未打包的任务可报告差异。')
  scan(task, order, data.scan)
  const type = String(data.type)
  if (!['short', 'wrong', 'damaged'].includes(type)) throw new Error('请选择少货、错货或破损。')
  const sku = Number(data.skuId)
  const quantity = units(data.quantity, total(task.work.picked, sku))
  const note = requiredText(data.note)
  const review = document(db, 'wms/review', 'FHJ', {
    orderId: order.id, taskId: task.id, container: task.work.container, status: 'exception', type, skuId: sku, quantity, note
  })
  const record = exception(db, order, 'review_difference', note, '复核岗', task, {
    skuId: sku, quantity, issueType: type, reviewNo: review.no, container: task.work.container
  })
  removePicked(db, task, sku, quantity, type, review)
  if (type === 'wrong') {
    const wrongSku = Number(data.wrongSkuId)
    if (wrongSku === sku || !rows(db, 'erp/product').some(x => x.id === wrongSku)) throw new Error('请输入不同的实扫商品。')
    const bin = getBin(db, task.warehouseId, wrongSku, String(data.wrongBin))
    if (bin.quarantined || bin.quantity - binReservations(db, task.warehouseId, wrongSku, bin.bin) < quantity
      || inventoryBuckets(db, task.warehouseId, wrongSku).available < quantity) {
      throw new Error('实扫商品的来源货位数量不足或待核查，先核实实物来源。')
    }
    bin.quantity -= quantity
    const moved = document(db, 'wms/isolation', 'GL', { orderId: order.id, taskId: task.id, warehouseId: task.warehouseId,
      skuId: wrongSku, quantity, bin: bin.bin, locationId: bin.locationId, status: 'held', kind: 'wrong_return', reviewNo: review.no })
    stockEvent(db, task, wrongSku, quantity, `可用·${bin.bin}`, '错货待回库', '错货转待退拣', moved.no, bin.locationId)
  }
  task.omsBlocked = true
  order.status = 'exception'
  task.work.verifiedAt = null
  assignStage(db, task, 'recheck')
  task.omsStage = 'picked'
  planSupplement(db, task, record)
  return record
}
function passReview(db: Database, order: Row, task: Row, data: Row) {
  permitWork(db, order)
  if (task.work.stage !== 'review' || !quantityReview(db, order, task)) throw new Error('实拣数量未满足原单，请先补拣。')
  scan(task, order, data.scan)
  if (openFor(db, order, 'pick_short').length
    || openFor(db, order, 'review_difference').some(x => (x.recovered || 0) < x.quantity)) throw new Error('仍有未补足的差异。')
  if (rows(db, 'wms/isolation').some(x => x.taskId === task.id && x.kind === 'wrong_return' && x.status === 'held')) {
    throw new Error('错货仍在待回库区，请先核实并回库。')
  }
  const review = document(db, 'wms/review', 'FHJ', { orderId: order.id, taskId: task.id,
    container: task.work.container, status: 'passed', items: grouped(task.details).map(([skuId, quantity]) => ({ skuId, quantity })) })
  task.work.verifiedAt = Date.now()
  task.omsBlocked = false
  order.status = 'fulfilling'
  assignStage(db, task, 'verified')
  for (const record of openFor(db, order, 'review_difference')) close(record, `原单补拣完成，复核 ${review.no} 已通过。`)
  log(order, `${review.no} 扫码复核通过`, '复核岗')
  return review
}
function countBin(db: Database, order: Row, data: Row) {
  const check = find(db, 'wms/bin-check', data.checkId)
  const matchesOrder = check.orderId === order.id || check.exceptionIds.some((id: number) => find(db, 'oms/exception', id).orderId === order.id)
  if (!matchesOrder || check.status !== 'pending') throw new Error('该货位核查已完成或不属于当前订单。')
  const bin = getBin(db, check.warehouseId, check.skuId, check.bin)
  const actual = units(data.quantity, Number.MAX_SAFE_INTEGER, 0)
  const note = requiredText(data.note, '请填写盘点核准说明。')
  if (actual < binReservations(db, check.warehouseId, check.skuId, check.bin)) {
    throw new Error('该货位仍有其他订单的已确认预占，请先完成对应的短拣核对。')
  }
  const delta = actual - bin.quantity
  if (delta) adjustPhysical(db, check, delta, '核准货位盘点差异', 'wms/bin-check')
  Object.assign(check, { status: 'done', actual, delta, note, approvedAt: Date.now(), approvedBy: '库存主管' })
  bin.quantity = actual
  bin.quarantined = false
  stockEvent(db, find(db, 'wms/shipment-order', check.taskId), check.skuId, Math.abs(delta), '待核查', `核准账面 ${actual}`, '货位盘点核准', check.no, bin.locationId)
  return check
}
function dispose(db: Database, order: Row, data: Row) {
  const item = find(db, 'wms/isolation', data.isolationId)
  if (item.orderId !== order.id || item.status !== 'held') throw new Error('隔离记录已处理或不属于当前订单。')
  const note = requiredText(data.note, '请填写实物核实及核准依据。')
  const allowed = item.kind === 'damaged' ? ['scrap'] : item.kind === 'wrong_return' ? ['return'] : ['return', 'loss']
  if (!allowed.includes(data.result)) throw new Error('请选择与实物情况相符的处置。')
  const disposition = document(db, 'wms/disposition', 'CZ', { orderId: order.id, taskId: item.taskId, warehouseId: item.warehouseId,
    skuId: item.skuId, locationId: item.locationId, bin: item.bin, isolationId: item.id, result: data.result, quantity: item.quantity, note, approvedBy: '库存主管' })
  if (data.result === 'return') getBin(db, item.warehouseId, item.skuId, item.bin).quantity += item.quantity
  else adjustPhysical(db, disposition, -item.quantity, data.result === 'scrap' ? '残次报废核准' : '短少核销核准', 'wms/disposition')
  Object.assign(item, { status: data.result, note, dispositionNo: disposition.no, resolvedAt: Date.now() })
  stockEvent(db, find(db, 'wms/shipment-order', item.taskId), item.skuId, item.quantity, '隔离待处置',
    data.result === 'return' ? `回库·${item.bin}` : '实物扣减', '库存处置核准', disposition.no, item.locationId)
  return item
}
