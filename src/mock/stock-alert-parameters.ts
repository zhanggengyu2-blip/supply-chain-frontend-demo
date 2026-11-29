export const defaultStockAlertDays = { minimum: 1, safety: 3, maximum: 20 }
export type StockAlertDays = typeof defaultStockAlertDays

export function resolveStockAlertDays(value?: Partial<StockAlertDays> | null): StockAlertDays {
  const { minimum, safety, maximum } = defaultStockAlertDays
  return {
    minimum: value?.minimum ?? minimum,
    safety: value?.safety ?? safety,
    maximum: value?.maximum ?? maximum
  }
}

export function validateStockAlertDays(value?: Partial<StockAlertDays> | null): StockAlertDays {
  const days = resolveStockAlertDays(value)
  const { minimum, safety, maximum } = days
  if (!Object.values(days).every(day => Number.isSafeInteger(day) && day >= 0) ||
    minimum > safety || safety > maximum) {
    throw new Error('请填写非负整数天数，并满足最小库存天数 ≤ 安全缓冲天数 ≤ 最大库存覆盖天数。')
  }
  return days
}
