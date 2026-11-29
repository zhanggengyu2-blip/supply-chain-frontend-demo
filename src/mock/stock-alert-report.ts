import type { Database } from './seed.ts'
import { inventoryBuckets } from './fulfillment-stock.ts'
import { isVirtualSalesSku, rows, skuSnapshot } from './master-data.ts'
import { purchaseSupply, salesHistory } from './replenishment-analysis.ts'
import { resolveStockAlertDays } from './stock-alert-parameters.ts'

export const stockAlertLabels = {
  severe: '严重低库存预警',
  low: '低库存预警',
  excess: '库存超量预警',
  normal: '未触发预警',
  unrated: '销量历史不足'
} as const

export type StockAlertStatus = keyof typeof stockAlertLabels
type DateRange = readonly [string, string]
export type StockAlertOptions = {
  day: string
  arrivalRange?: DateRange
  warehouseId?: number
  keyword?: string
}

const priority: Record<StockAlertStatus, number> = { severe: 0, low: 1, excess: 2, normal: 3, unrated: 4 }
const ceilQuantity = (daily: number, days: number) => Math.ceil(Number((daily * days).toFixed(6)))

export function evaluateStockAlert(
  physical: number, inboundWithinRange: number, thresholds: { minimum: number; safety: number; maximum: number } | null
) {
  if (!thresholds) return { status: 'unrated' as const, countedInbound: 0, comparison: physical }
  if (physical > thresholds.maximum) return { status: 'excess' as const, countedInbound: 0, comparison: physical }

  const countedInbound = physical < thresholds.safety ? inboundWithinRange : 0
  const comparison = Number((physical + countedInbound).toFixed(6))
  if (comparison < thresholds.minimum) return { status: 'severe' as const, countedInbound, comparison }
  if (comparison < thresholds.safety) return { status: 'low' as const, countedInbound, comparison }
  return { status: 'normal' as const, countedInbound, comparison }
}

export function stockAlertReport(db: Database, options: StockAlertOptions) {
  const warehouses = rows(db, 'erp/warehouse').filter(warehouse =>
    options.warehouseId == null || options.warehouseId === warehouse.id)
  const keyword = (options.keyword ?? '').trim().toLocaleLowerCase()
  const products = rows(db, 'erp/product').filter(product =>
    !product.masterDataIssue && !isVirtualSalesSku(db, product.id) &&
    (!keyword || [product.name, product.skuCode].some(value => String(value ?? '').toLocaleLowerCase().includes(keyword))))

  return products.flatMap(product => {
    const item = skuSnapshot(db, product.id)
    const supply = purchaseSupply(db, product.id)
    return warehouses.flatMap(warehouse => {
      const stock = inventoryBuckets(db, warehouse.id, product.id)
      const scheduled = supply.filter(batch => batch.warehouseId === warehouse.id)
      const enabled = product.status === 0 && (warehouse.status ?? 0) === 0
      if (!enabled && stock.physical === 0 && !scheduled.length) return []
      const { daily } = salesHistory(db, product.id, warehouse.id, options.day)
      const days = resolveStockAlertDays(warehouse.stockAlertDays)
      const thresholds = daily === null ? null : {
        minimum: ceilQuantity(daily, days.minimum),
        safety: ceilQuantity(daily, days.safety),
        maximum: ceilQuantity(daily, days.maximum)
      }
      const inTransit = scheduled.reduce((sum, batch) => sum + batch.quantity, 0)
      const arrivalRange = options.arrivalRange
      const inWindow = arrivalRange ? scheduled.filter(batch =>
        batch.date >= options.day && batch.date >= arrivalRange[0] && batch.date <= arrivalRange[1]) : []
      const result = evaluateStockAlert(stock.physical, inWindow.reduce((sum, batch) => sum + batch.quantity, 0), thresholds)
      return [{
        key: product.id + '/' + warehouse.id,
        itemId: Number(product.id),
        name: String(item.name ?? ''),
        code: String(item.code ?? ''),
        unit: item.unit as string | undefined,
        photo: product.imageUrl as string | undefined,
        warehouseId: Number(warehouse.id),
        warehouseName: String(warehouse.name),
        physical: stock.physical,
        reserved: stock.reserved + stock.picked,
        canRequest: enabled,
        inTransit,
        ...result,
        thresholds,
        daily,
        days
      }]
    })
  }).sort((first, second) =>
    priority[first.status] - priority[second.status] ||
    first.code.localeCompare(second.code, 'zh-CN', { numeric: true }) ||
    first.warehouseId - second.warehouseId)
}

export type StockAlertRow = ReturnType<typeof stockAlertReport>[number]
