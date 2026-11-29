import type { Database, Row } from './seed.ts'
import { rows, skuById } from './master-data.ts'
import { PLATFORMS } from './order-origin.ts'

const clean = (value: unknown) => String(value ?? '').trim()
export const presetSkuCode = (id: number) => `SKU-${String(id).padStart(3, '0')}`
export const presetSkuId = (platform: string, index: number) => (index + Object.keys(PLATFORMS).indexOf(platform)) % 6 + 1
const mappings = (db: Database) => db.tables['oms/sku-mapping'] ??= []
const forKey = (db: Database, shop: Row, externalSkuId: string) =>
  mappings(db).filter(row => row.platform === shop.platform && row.shopId === shop.id && row.externalSkuId === externalSkuId)

export function seedSkuMapping(db: Database, shop: Row, skuId: number) {
  const externalSkuId = presetSkuCode(skuId)
  if (forKey(db, shop, externalSkuId).length) return
  mappings(db).push({ id: db.sequence++, shopId: shop.id, platform: shop.platform, externalSkuId,
    externalProductId: '', skuId, enabled: true })
}

export function migrateSkuMappings(db: Database) {
  if (db.tables['oms/sku-mapping']) return
  db.tables['oms/sku-mapping'] = []
  for (const shop of rows(db, 'oms/shop')) {
    if (!PLATFORMS[shop.platform]) continue
    for (let index = 0; index < 4; index++) {
      const skuId = presetSkuId(shop.platform, index)
      const code = presetSkuCode(skuId)
      const prefixes: Record<string, string> = { taobao:'TB', jd:'JD', douyin:'DY', pdd:'PDD' }
      const presetNo = `${prefixes[shop.platform]}-${shop.code}-00${index + 1}`
      const knownSource = rows(db, 'oms/platform-order').some(x => x.shopId === shop.id && x.platform === shop.platform &&
        x.no === presetNo && x.version === 1 && x.items?.length === 1 && x.items[0].skuCode === code)
      const candidates = rows(db, 'erp/product').filter(x => x.skuCode?.toUpperCase() === code)
      if (knownSource && candidates.length === 1 && candidates[0].id === skuId) seedSkuMapping(db, shop, skuId)
    }
  }
}

export function mappedSku(db: Database, source: Row, item: Row) {
  const shop = rows(db, 'oms/shop').find(x => x.id === source.shopId && x.platform === source.platform)
  const externalSkuId = clean(item.externalSkuId ?? item.skuCode)
  if (!shop) throw new Error('待处理：来源店铺与平台不匹配。')
  const matches = forKey(db, shop, externalSkuId)
  if (matches.length !== 1 || !matches[0].enabled) throw new Error(`待处理：平台 SKU ${externalSkuId || '未填写'} 未匹配有效映射，请维护平台 SKU 映射后重试。`)
  const mapping = matches[0]
  if (mapping.externalProductId && item.externalProductId && mapping.externalProductId !== item.externalProductId) {
    throw new Error(`待处理：平台 SKU ${externalSkuId} 的平台商品 ID 与映射不一致。`)
  }
  return skuById(db, mapping.skuId, true)
}

export function saveSkuMapping(db: Database, id: number | undefined, data: Row) {
  const list = mappings(db)
  const existing = id == null ? undefined : list.find(row => row.id === id)
  if (id != null && !existing) throw new Error('映射记录不存在。')
  const shop = rows(db, 'oms/shop').find(row => row.id === Number(data.shopId))
  const externalSkuId = clean(data.externalSkuId)
  const externalProductId = clean(data.externalProductId)
  if (!shop || !PLATFORMS[shop.platform] || !externalSkuId || externalSkuId.length > 100 || externalProductId.length > 100) {
    throw new Error('请选择来源店铺并填写有效的平台 SKU ID。')
  }
  if (existing && (existing.shopId !== shop.id || existing.externalSkuId !== externalSkuId)) {
    throw new Error('已建立的映射不能更换身份，请停用旧映射并新建。')
  }
  if (forKey(db, shop, externalSkuId).some(row => row !== existing)) throw new Error('该平台店铺下的平台 SKU ID 已有映射。')
  const enabled = data.enabled !== false
  const skuId = Number(data.skuId)
  if (enabled || skuId !== existing?.skuId) skuById(db, skuId, enabled)
  const fields = { platform: shop.platform, shopId: shop.id, externalSkuId, externalProductId, skuId, enabled }
  if (existing) return Object.assign(existing, fields)
  const row = { id: db.sequence++, ...fields }
  list.push(row)
  return row
}
