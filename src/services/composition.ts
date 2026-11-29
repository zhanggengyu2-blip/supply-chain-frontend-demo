import request from '@/config/axios'

export type Kind = 'bundle' | 'bom'
export type CatalogSku = { id: number; skuCode: string; name: string; unitName?: string; status: number; masterDataIssue?: string }
export type SkuView = { id: number; code?: string; name: string; unit?: string; enabled: boolean }
export type ComponentLine = { skuId?: number; quantity?: number }
export type Relation = {
  id: number; skuId: number; sku: SkuView; code: string; status: string; remark: string;
  version?: number; publishedAt?: number; retiredAt?: number;
  items: (Required<ComponentLine> & { sku: SkuView })[]
}
export type Relations = { produced: Relation[]; usedIn: Relation[]; bundles: Relation[] }
export type WarehouseChoice = { id: number; name: string; defaultStatus?: boolean }
export type BundleStock = { quantity: number | null; reason: string; items: {
  sku: SkuView; quantity: number; available: number | null; count: number | null
}[] }

export const compositionPaths = { bundle:'/erp/product/bundle', bom:'/erp/product/bom' }
export const stateLabel: Record<string, string> = {
  draft:'草稿', published:'已发布', retired:'已停用', enabled:'已启用', disabled:'已停用'
}
export const stateTone = (status: string) => ['published', 'enabled'].includes(status) ? 'success'
  : status === 'draft' ? 'warning' : 'info'
export const skuLabel = (sku: CatalogSku) => `${sku.skuCode || sku.id} · ${sku.name}`

export const relationsForSku = (id: number): Promise<Relations> =>
  request.get({ url:'/erp/product-relations/get', params:{id} })
export const listRelations = (kind: Kind): Promise<Relation[]> =>
  request.get({ url:`/erp/${kind}/list` })
export const getRelation = (kind: Kind, id: number): Promise<Relation> =>
  request.get({ url:`/erp/${kind}/get`, params:{id} })
export const writeRelation = (kind: Kind, action: string, id?: number, data?: object): Promise<number | true> =>
  request.post({ url:`/erp/${kind}/${action}`, params:{id}, data })
export const getBundleStock = (id: number, warehouseId: number): Promise<BundleStock> =>
  request.get({ url:'/erp/bundle/availability', params:{id, warehouseId} })
export const previewBundle = (data: object): Promise<BundleStock> =>
  request.post({ url:'/erp/bundle/preview', data })
export const listCatalog = (): Promise<CatalogSku[]> => request.get({ url:'/erp/product/list' })
export const listWarehouses = (): Promise<WarehouseChoice[]> => request.get({ url:'/erp/warehouse/list' })
