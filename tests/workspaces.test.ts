import { beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { DEPARTMENTS_PATH, HOME_PATH, legacyPages, menuGroups, pageFor, PLATFORMS_PATH, USERS_PATH } from '../src/config/workspaces.ts'
import { closePage, closeWorkspaceTabs, initialTabs, pruneTabs, restoreTabs, visitPage } from '../src/services/workspace-tabs.ts'
import { canOpenPage, organizationState } from '../src/mock/organization.ts'
import { dispatch, resetDatabase, snapshot } from '../src/mock/engine.ts'
import { makeSeed } from '../src/mock/seed.ts'
import { upgradePresentation } from '../src/mock/presentation.ts'
import { summarizeSupplyChain } from '../src/services/overview.ts'

const adminAccess = (path: string) => canOpenPage(organizationState(snapshot()), path)
const select = (id: number) => dispatch({ url: '/organization/session/select', data: { id } })

beforeEach(resetDatabase)

test('统一导航按业务分组，旧页面有唯一归并入口', () => {
  assert.deepEqual(menuGroups.map(group => group.title), ['概览', '采购管理', '销售与履约', '渠道管理', '仓储作业', '库存管理', '基础资料'])
  const paths = menuGroups.flatMap(group => group.sections.flatMap(section => section.paths))
  assert.equal(paths.length, new Set(paths).size)
  assert.ok(paths.every(path => pageFor(path)))
  assert.equal(pageFor('/erp/planning/health'), undefined)
  assert.equal(legacyPages['/erp/planning/health'], '/erp/stock/alerts')
  assert.equal(legacyPages['/erp/stock/warehouse'], '/wms/md/warehouse')
  assert.equal(legacyPages['/wms/inventory/history'], '/erp/stock/record')
})

test('合并后仓储库存默认查询正库存', async () => {
  const result = await dispatch({ url: '/wms/inventory/page', params: { onlyPositiveQuantity: true } })
  assert.ok(result.total > 0)
  assert.ok(result.list.every((row: { quantity: number }) => row.quantity > 0))
})

test('跨业务页签共用一排，保留查询地址并且只保留一份', () => {
  const tabs = initialTabs()
  visitPage(tabs, '/erp/purchase/order', adminAccess)
  visitPage(tabs, '/oms/orders/8001', adminAccess)
  visitPage(tabs, '/wms/inventory/aging?sku=1&wh=2', adminAccess)
  visitPage(tabs, '/wms/inventory/aging?sku=2&wh=3', adminAccess)
  assert.deepEqual(tabs.tabs.map(tab => tab.path), [HOME_PATH, '/erp/purchase/order', '/oms/orders/8001', '/wms/inventory/aging'])
  assert.equal(tabs.tabs.at(-1)?.location, '/wms/inventory/aging?sku=2&wh=3')
  assert.equal(closePage(tabs, '/wms/inventory/aging'), '/oms/orders/8001')
  assert.equal(closeWorkspaceTabs(tabs, '/oms/orders/8001'), '/oms/orders/8001')
  assert.deepEqual(tabs.tabs.map(tab => tab.path), [HOME_PATH,'/oms/orders/8001'])
})

test('恢复旧页签时归并重复路由并过滤无权限入口', async () => {
  const old = { erp: { paths: ['/erp/planning/health', '/erp/stock/alerts', '/unknown'] }, wms: { paths: ['/wms/inventory/history', '/wms/md/warehouse'] } }
  const tabs = restoreTabs(JSON.stringify(old), adminAccess)
  assert.deepEqual(tabs.tabs.map(tab => tab.path), [HOME_PATH, '/erp/stock/alerts', '/erp/stock/record', '/wms/md/warehouse'])
  assert.deepEqual(restoreTabs('invalid', adminAccess), initialTabs())
  await select(5)
  pruneTabs(tabs, adminAccess)
  assert.deepEqual(tabs.tabs.map(tab => tab.path), [HOME_PATH, '/erp/stock/record', '/wms/md/warehouse'])
})

test('用户随单一所属部门继承可用菜单，部门转移后立即改变', async () => {
  const menus = ['/erp/stock/alerts', '/oms/orders', '/wms/order/receipt']
  const id = await dispatch({ url: '/organization/department/save', data: { name: '履约协作部', menuPaths: menus } })
  const member = { name: '孙洁', username: 'sunjie', departmentId: id, enabled: true }
  const userId = await dispatch({ url: '/organization/user/save', data: member })
  await assert.rejects(dispatch({ url: '/organization/department/delete', data: { id } }), /部门成员/)
  await select(userId)
  assert.ok(menus.every(adminAccess))
  assert.equal(adminAccess('/oms/orders/8001'), true)
  assert.equal(adminAccess('/erp/purchase/order'), false)
  assert.equal(adminAccess(DEPARTMENTS_PATH), false)
  await assert.rejects(dispatch({ url: '/organization/department/save', data: { name: '其他', menuPaths: [] } }), /管理权限/)
  await select(1)
  await dispatch({ url: '/organization/user/save', data: { id: userId, ...member, departmentId: 2 } })
  await select(userId)
  assert.equal(adminAccess('/oms/orders/8001'), true)
  assert.equal(adminAccess('/wms/order/receipt'), false)
  assert.equal(adminAccess('/erp/stock/alerts'), false)
  await select(1)
  await dispatch({ url: '/organization/user/save', data: { id: userId, ...member, departmentId: 2, enabled: false } })
  await assert.rejects(select(userId), /不可用/)
})

test('组织管理保留管理员入口，开放平台仅对服务商账号开放', async () => {
  assert.equal(adminAccess(DEPARTMENTS_PATH), true)
  assert.equal(adminAccess(USERS_PATH), true)
  assert.equal(adminAccess(PLATFORMS_PATH), false)
  await assert.rejects(dispatch({ url: '/organization/department/save', data: { name: '异常授权', menuPaths: [USERS_PATH] } }), /所选菜单/)
  await select(2)
  assert.equal(adminAccess(PLATFORMS_PATH), true)
  assert.equal(adminAccess(DEPARTMENTS_PATH), false)
  assert.equal(adminAccess('/erp/purchase/order'), false)
  assert.equal(snapshot().tables['platform/session'][0].role, 'provider')
  await select(4)
  assert.equal(adminAccess(PLATFORMS_PATH), false)
  assert.equal(adminAccess('/oms/orders'), true)
  assert.equal(snapshot().tables['platform/session'][0].role, 'merchant')
})

test('总览指标按当前业务数量计算，不重复累加 ERP/WMS 同一库存',()=>{
  const db=makeSeed(),summary=summarizeSupplyChain(db)
  assert.equal(summary.inventoryQuantity,db.tables['wms/inventory'].reduce((s,r)=>s+r.quantity,0))
  assert.equal(summary.pendingTasks,6)
  assert.equal(summary.pendingSalesQuantity,5129);assert.equal(summary.pendingPurchaseQuantity,540)
  assert.equal(summary.attention.find(x=>x.title==='盘点差异待确认')?.count,1)
  db.tables['erp/sale-order'].find(x=>x.id===2001)!.outCount=14
  assert.equal(summarizeSupplyChain(db).pendingSalesQuantity,5115)
})
test('预置业务资料没有演示标签，旧缓存只升级文案并保留已操作的状态和数量',()=>{
  const fresh=makeSeed();assert.doesNotMatch(JSON.stringify(fresh.tables),/演示|模拟|虚构|DEMO|Mock/)
  const old=makeSeed();old.version=1;old.tables['erp/supplier'][0].name='演示供应商甲'
  old.tables['erp/purchase-order'][0].no='PO-DEMO-001';old.tables['wms/receipt-order'][0].bizOrderNo='PO-DEMO-001'
  old.tables['wms/inventory'][0].quantity=37;old.tables['wms/receipt-order'][0].status=4
  const upgraded=upgradePresentation(old)
  assert.equal(upgraded.version,2);assert.equal(upgraded.tables['wms/inventory'][0].quantity,37)
  assert.equal(upgraded.tables['wms/receipt-order'][0].status,4)
  assert.equal(upgraded.tables['erp/purchase-order'][0].no,upgraded.tables['wms/receipt-order'][0].bizOrderNo)
  assert.doesNotMatch(JSON.stringify(upgraded.tables),/演示|模拟|DEMO/)
})
