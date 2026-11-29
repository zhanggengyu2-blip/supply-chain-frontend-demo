import type { Database, Row } from './seed.ts'
import { rows, requireRecord, localDay } from './replenishment-data.ts'
import { analyze, transfers } from './replenishment-analysis.ts'
import { skuById, assertPhysicalSku } from './master-data.ts'

export type ForecastResult = {
  count: number
  issues: { skuId: number; warehouseId: number; reason: string }[]
}

export function generateForecast(db: Database, data: Row): ForecastResult {
  if (!Array.isArray(data.skus) || !Array.isArray(data.warehouses) || !data.skus.length || !data.warehouses.length) {
    throw Error('请选择商品及仓库。')
  }
  const skus = [...new Set<number>(data.skus)]
  const warehouses = [...new Set<number>(data.warehouses)]
  for (const id of skus) assertPhysicalSku(db, skuById(db, id, true).id)
  for (const id of warehouses) requireRecord(db, 'erp/warehouse', id)

  const batchId = db.sequence++
  const time = Date.now()
  const cut = localDay(time)
  const reports: Row[] = []
  const issues: ForecastResult['issues'] = []
  for (const skuId of skus) {
    for (const warehouseId of warehouses) {
      const analysis = analyze(db, skuId, warehouseId, cut)
      if (analysis.sales.forecast === null) {
        issues.push({ skuId, warehouseId, reason: `${analysis.skuName} / ${analysis.warehouseName} 缺少完整三个周期的销量` })
        continue
      }
      reports.push({
        ...analysis, id: db.sequence++, sessionId: batchId, time,
        transfers: transfers(db, skuId, warehouseId, cut)
      })
    }
  }

  // 沿用旧报告的批次关联字段，以兼容浏览器中已有的报告和缺数记录。
  rows(db, 'plan/session').unshift({ id: batchId, issues })
  rows(db, 'plan/report').unshift(...reports)
  return { count: reports.length, issues }
}

export function latestReports(db: Database) {
  const seen = new Set<string>()
  const latest = rows(db, 'plan/report').filter(report => {
    const key = report.skuId + '/' + report.warehouseId
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  const batches = rows(db, 'plan/session')
  return latest.map(report => {
    const issue = batches.some(batch => batch.id > report.sessionId &&
      batch.issues.some((row: Row) => row.skuId === report.skuId && row.warehouseId === report.warehouseId))
    return { ...report, refreshWarning: issue ? '最近一次分析数据不足，仍显示此前报告。' : '' }
  })
}
