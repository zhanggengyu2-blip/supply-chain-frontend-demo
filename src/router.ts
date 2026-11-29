import { ElMessage } from 'element-plus'
import { createRouter, createWebHashHistory } from 'vue-router'
import { businessPages, groupFor, HOME_PATH, legacyPages } from './config/workspaces'
import { canAccess } from './services/organization-access'

const views = import.meta.glob('./views/**/index.vue')
const names: Record<string, string> = {
  'wms/order/receipt': 'WmsReceiptOrder', 'wms/order/shipment': 'WmsShipmentOrder',
  'wms/order/movement': 'WmsMovementOrder', 'wms/order/check': 'WmsCheckOrder'
}
export { navigation } from './config/workspaces'

const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', redirect: HOME_PATH },
    { path: HOME_PATH, name: 'SupplyChainOverview', component: () => import('./views/overview/index.vue'), meta: { title: '供应链总览' } },
    ...businessPages.map(page => ({
      path: page.path,
      name: names[page.view!] ?? page.view!.replaceAll('/', '-'),
      component: views[`./views/${page.view}/index.vue`],
      meta: { title: page.title, module: page.module, group: groupFor(page.path)?.title }
    })),
    ...Object.entries(legacyPages).map(([path, destination]) => ({
      path,
      redirect: path === '/wms/md/merchant'
        ? to => ({ path: to.query.type === '1' ? '/erp/sale/customer' : destination })
        : destination
    })),
    { path: '/oms/orders/:id(\\d+)', name: 'OmsOrderDetail', component: () => import('./views/oms/orders/Detail.vue'), meta: { title: '订单详情', module: 'OMS' } },
    { path: '/:pathMatch(.*)*', redirect: HOME_PATH }
  ],
  scrollBehavior: () => ({ top: 0 })
})

router.beforeEach(to => {
  if (canAccess(to.path)) return
  ElMessage.warning('当前用户没有访问此页面的权限。')
  return HOME_PATH
})

router.afterEach(to => { document.title = `${String(to.meta.title || '供应链总览')} · 供应链业务协同平台` })
export default router
