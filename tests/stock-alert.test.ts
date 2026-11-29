import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { dispatch, resetDatabase, snapshot } from '../src/mock/engine.ts'
import { localDay, plus } from '../src/mock/replenishment-data.ts'
import { evaluateStockAlert, stockAlertReport } from '../src/mock/stock-alert-report.ts'

beforeEach(resetDatabase)

test('低库存预警按范围计入采购在途，超量预警按实物库存判断', () => {
  const thresholds = { minimum: 5, safety: 12, maximum: 40 }
  assert.equal(evaluateStockAlert(3, 0, thresholds).status, 'severe')
  assert.equal(evaluateStockAlert(3, 2, thresholds).status, 'low')
  assert.equal(evaluateStockAlert(12, 20, thresholds).status, 'normal')
  assert.deepEqual(evaluateStockAlert(41, 20, thresholds), { status: 'excess', countedInbound: 0, comparison: 41 })
  assert.equal(evaluateStockAlert(5, 0, null).status, 'unrated')

  const day = localDay()
  const build = (arrivalRange?: [string, string]) => stockAlertReport(snapshot(), {
    day, keyword: '收纳盒', warehouseId: 3, arrivalRange
  })[0]
  const row = build([day, plus(day, 7)])
  assert.equal(row.physical, 73)
  assert.equal(row.inTransit, 12)
  assert.equal(row.countedInbound, 12)
  assert.equal(row.comparison, 85)
  assert.equal(build([day, plus(day, 4)]).countedInbound, 0)
  assert.equal(build().inTransit, 12)
  assert.equal(build().comparison, 73)
})

test('仓库保存独立的预警天数，留空按默认值且三档保持有序', async () => {
  const warehouse = snapshot().tables['erp/warehouse'].find(row => row.id === 2)!
  const fields = { id: warehouse.id, code: warehouse.code, name: warehouse.name, sort: warehouse.sort }
  await dispatch({ url: '/wms/warehouse/update', data: { ...fields, stockAlertDays: { maximum: 12 } } })
  const report = stockAlertReport(snapshot(), { day: localDay(), keyword: '便携雨伞' })
  assert.deepEqual(report.find(row => row.warehouseId === 2)?.days, { minimum: 1, safety: 3, maximum: 12 })
  assert.deepEqual(report.find(row => row.warehouseId === 1)?.days, { minimum: 1, safety: 3, maximum: 20 })
  await assert.rejects(dispatch({
    url: '/wms/warehouse/update', data: { ...fields, stockAlertDays: { minimum: 4, safety: 2 } }
  }), /天数/)
  assert.equal(snapshot().tables['erp/warehouse'].find(row => row.id === 2)?.stockAlertDays.maximum, 12)
})

test('生成采购申请写入对应需求仓和单品，审批记录保持为空', async () => {
  const need = plus(localDay(), 7)
  const id = await dispatch({ url: '/plan/request', data: { skuId: 2, warehouseId: 3, quantity: 10, need, purpose: '低库存预警补货' } })
  const request = snapshot().tables['plan/request'].find(row => row.id === id)!
  assert.equal(request.warehouseId, 3)
  assert.equal(request.skuId, 2)
  assert.equal(request.quantity, 10)
  assert.equal(request.need, need)
  assert.deepEqual(request.history, [])
})
