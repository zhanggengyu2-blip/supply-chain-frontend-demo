import pages from '../../docs/pages.json' with { type: 'json' }

export type Page = { path: string; title: string; module: string; view?: string; sharedWith?: string[] }
type MenuSection = { title?: string; paths: string[] }
export type MenuGroup = { id: string; title: string; icon: string; sections: MenuSection[] }

export const HOME_PATH = '/overview'
export const DEPARTMENTS_PATH = '/settings/departments'
export const USERS_PATH = '/settings/users'
export const PLATFORMS_PATH = '/settings/platforms'

export const businessPages: Page[] = pages
export const navigation: Page[] = [{ path: HOME_PATH, title: '供应链总览', module: 'OVERVIEW' }, ...businessPages]

export const menuGroups: MenuGroup[] = [
  { id: 'overview', title: '概览', icon: 'ep:data-board', sections: [{ paths: [HOME_PATH, '/erp/home'] }] },
  { id: 'purchase', title: '采购管理', icon: 'ep:shopping-cart', sections: [{ paths: [
    '/erp/planning/forecast', '/erp/planning/policy', '/erp/planning/request', '/erp/purchase/order', '/erp/purchase/in'
  ] }] },
  { id: 'orders', title: '销售与履约', icon: 'ep:document', sections: [
    { title: '销售', paths: ['/erp/sale/order'] },
    { title: '履约', paths: ['/oms/home', '/oms/orders', '/oms/fulfillment', '/oms/exceptions', '/oms/sales-analysis'] }
  ] },
  { id: 'channels', title: '渠道管理', icon: 'ep:connection', sections: [{ paths: ['/oms/channels', '/oms/sync'] }] },
  { id: 'warehouse', title: '仓储作业', icon: 'ep:takeaway-box', sections: [{ paths: [
    '/wms/home', '/wms/order/receipt', '/wms/order/shipment', '/wms/order/movement', '/wms/order/check'
  ] }] },
  { id: 'inventory', title: '库存管理', icon: 'ep:box', sections: [
    { title: '库存查询', paths: ['/erp/stock/stock', '/wms/inventory/index', '/erp/stock/record'] },
    { title: '库存分析', paths: ['/erp/stock/alerts', '/wms/inventory/aging'] }
  ] },
  { id: 'master-data', title: '基础资料', icon: 'ep:files', sections: [
    { title: '单品资料', paths: [
      '/erp/product/product', '/erp/product/category', '/erp/product/unit', '/erp/product/bundle',
      '/erp/product/bom', '/wms/md/item', '/wms/md/item/brand'
    ] },
    { title: '仓库及往来', paths: ['/wms/md/warehouse', '/erp/purchase/supplier', '/erp/sale/customer'] }
  ] }
]

export const legacyPages: Readonly<Record<string, string>> = {
  '/erp/planning/health': '/erp/stock/alerts',
  '/erp/stock/warehouse': '/wms/md/warehouse',
  '/wms/inventory/history': '/erp/stock/record',
  '/wms/md/item/category': '/erp/product/category',
  '/wms/md/merchant': '/erp/purchase/supplier',
  '/oms': '/oms/home'
}

export const orderDetailId = (path: string) => /^\/oms\/orders\/(\d+)$/.exec(path)?.[1]
export const canonicalPath = (path: string) => Object.hasOwn(legacyPages, path) ? legacyPages[path] : path
export const menuPathFor = (path: string) => orderDetailId(path) ? '/oms/orders' : canonicalPath(path)
export const pageFor = (path: string): Page | undefined => {
  const id = orderDetailId(path)
  return id ? { path, title: '订单详情 · ' + id, module: 'OMS' } : navigation.find(page => page.path === path)
}
export const groupFor = (path: string) => menuGroups.find(group =>
  group.sections.some(section => section.paths.includes(menuPathFor(path))))
export const grantablePaths = menuGroups.flatMap(group => group.sections.flatMap(section =>
  section.paths.filter(path => path !== HOME_PATH)))
