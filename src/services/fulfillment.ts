import { snapshot } from '../mock/engine'
import { candidateWarehouses, promisedAt, warehouseDeadline } from '../mock/fulfillment'
import request from '../config/axios'
export { CASES, CANCEL_STATE, WORK_STAGE, promisedAt, warehouseDeadline } from '../mock/fulfillment'

export const fulfillmentAction = (action: string, id?: number, data: Record<string, unknown> = {}) =>
  request.post({ url: `/oms/fulfillment/${action}`, params: { id }, data })

export function readFulfillment(orderId: number, primaryId?: number, maxExtraFreight?: number) {
  const db = snapshot()
  const table = (key: string) => db.tables[key] || []
  const order = table('oms/order').find(x => x.id === orderId)
  if (!order) return undefined
  const task = table('wms/shipment-order').find(x => x.id === order.taskId)
  const wave = table('wms/wave').find(x => x.id === task?.work?.waveId)
  const own = (key: string) => table(key).filter(x => x.orderId === orderId)
  const picks = own('wms/picking-task').filter(x => x.taskId === task?.id)
  const wavePicks = table('wms/picking-task').filter(x => wave?.taskIds.includes(x.taskId) && x.type === 'original')
  const aggregate = new Map<string, { skuId: number; bin: string; quantity: number }>()
  for (const pick of wavePicks) {
    for (const line of pick.lines.filter(x => !x.confirmedAt)) {
      const key = line.skuId + ':' + line.bin
      const previous = aggregate.get(key)
      if (previous) previous.quantity += line.quantity
      else aggregate.set(key, { skuId: line.skuId, bin: line.bin, quantity: line.quantity })
    }
  }
  const product = (id: number) => table('erp/product').find(x => x.id === id)?.name || String(id)
  const warehouse = (id: number) => table('erp/warehouse').find(x => x.id === id)?.name || '—'
  const exceptionIds = new Set(own('oms/exception').map(x => x.id))
  return {
    order, task, wave, picks, aggregate: [...aggregate.values()], product, warehouse,
    products: table('erp/product'), warehouses: table('erp/warehouse'),
    routes: own('oms/routing'), fulfillments: own('oms/fulfillment'),
    exceptions: own('oms/exception'), checks: table('wms/bin-check').filter(x => x.orderId === orderId || x.exceptionIds.some(id => exceptionIds.has(id))),
    isolation: own('wms/isolation'), reviews: own('wms/review'), events: own('wms/shipment-event'), stockLog: own('wms/stock-state-log'),
    eligibleWave: table('wms/shipment-order').filter(x => x.id !== task?.id && x.warehouseId === task?.warehouseId
      && x.work?.stage === 'ready' && !x.work.waveId),
    candidates: primaryId && ['approved', 'exception'].includes(order.status) ? candidateWarehouses(db, { ...order, maxExtraFreight: maxExtraFreight ?? order.maxExtraFreight }, primaryId) : []
  }
}
