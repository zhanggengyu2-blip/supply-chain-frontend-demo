<script setup lang="ts">
import {computed,onActivated,shallowRef} from 'vue'
import {useRouter} from 'vue-router'
import {snapshot} from '@/mock/engine'
import {summarizeSupplyChain} from '@/services/overview'
import {canAccess} from '@/services/organization-access'
import {PLATFORMS_PATH} from '@/config/workspaces'
const router=useRouter(),data=shallowRef(snapshot()),updatedAt=shallowRef(new Date())
function refresh(){data.value=snapshot();updatedAt.value=new Date()}
onActivated(refresh)
const summary=computed(()=>summarizeSupplyChain(data.value))
const cards=computed(()=>[
 {label:'销售待出库数量',value:summary.value.pendingSalesQuantity,unit:'件',caption:'已审批销售订单的剩余出库数量',path:'/erp/sale/order',icon:'ep:tickets'},
 {label:'仓储待执行单据',value:summary.value.pendingTasks,unit:'单',caption:'入库、出库、移库及盘点草稿',path:'/wms/home',icon:'ep:box'},
 {label:'采购待入库数量',value:summary.value.pendingPurchaseQuantity,unit:'件',caption:'已审批采购订单的剩余入库数量',path:'/erp/purchase/order',icon:'ep:shopping-cart'},
 {label:'库存总数量',value:summary.value.inventoryQuantity,unit:'件',caption:'按仓库与商品汇总当前库存',path:canAccess('/wms/inventory/index')?'/wms/inventory/index':'/erp/stock/stock',icon:'ep:goods'}].filter(card=>canAccess(card.path)))
const attention=computed(()=>summary.value.attention.filter(item=>canAccess(item.path)))
const tasks=computed(()=>summary.value.tasks.filter(item=>canAccess(item.path)))
const shortcuts=[
  {path:'/erp/purchase/order',title:'采购订单'},
  {path:'/erp/stock/stock',title:'即时库存'},
  {path:'/wms/order/receipt',title:'仓库入库'},
  {path:'/wms/order/shipment',title:'出库管理'},
  {path:'/oms/orders',title:'履约订单'},
  {path:PLATFORMS_PATH,title:'开放平台配置'}
]
const visibleShortcuts=computed(()=>shortcuts.filter(item=>canAccess(item.path)))
</script>
<template><div class="supply-overview"><div class="overview-toolbar"><span>业务运行概况</span><div><small>更新于 {{ updatedAt.toLocaleTimeString('zh-CN',{hour12:false}) }}</small><el-button text @click="refresh"><Icon icon="ep:refresh"/>刷新</el-button></div></div>
<div v-if="cards.length" class="metric-grid"><button v-for="card in cards" :key="card.label" class="metric" @click="router.push(card.path)"><div class="metric-label">{{ card.label }}<Icon :icon="card.icon" :size="19"/></div><div class="metric-value">{{ card.value.toLocaleString('zh-CN') }}<small>{{ card.unit }}</small></div><div class="metric-caption">{{ card.caption }}</div></button></div>
<div v-if="canAccess('/erp/sale/order') || attention.length" class="overview-columns"><section v-if="canAccess('/erp/sale/order')" class="overview-panel"><div class="panel-heading"><h2>销售订单出库进度</h2><el-button link type="primary" @click="router.push('/erp/sale/order')">查看全部 <Icon icon="ep:arrow-right"/></el-button></div><el-table :data="summary.sales" empty-text="暂无待出库订单"><el-table-column label="销售订单" prop="no" min-width="150"/><el-table-column label="客户" prop="customerName" min-width="150" show-overflow-tooltip/><el-table-column label="待出库" prop="remaining" width="80" align="right"/><el-table-column label="出库进度" min-width="130"><template #default="{row}"><el-progress :percentage="Math.round((row.outCount||0)/row.totalCount*100)" :stroke-width="5"/></template></el-table-column></el-table></section>
<section v-if="attention.length" class="overview-panel"><div class="panel-heading"><h2>需要关注</h2><Icon icon="ep:bell"/></div><button v-for="item in attention" :key="item.title" class="attention-row" @click="router.push(item.path)"><div><strong>{{ item.title }}</strong><small>{{ item.description }}</small></div><span :class="{'has-count':item.count>0}">{{ item.count }}</span><Icon icon="ep:arrow-right"/></button><div class="panel-footnote">根据业务单据状态与盘点数量计算</div></section></div>
<div v-if="canAccess('/erp/purchase/order') || tasks.length" class="overview-columns"><section v-if="canAccess('/erp/purchase/order')" class="overview-panel"><div class="panel-heading"><h2>采购入库跟进</h2><el-button link type="primary" @click="router.push('/erp/purchase/order')">查看全部 <Icon icon="ep:arrow-right"/></el-button></div><el-table :data="summary.purchase" empty-text="暂无待入库采购订单"><el-table-column label="采购订单" prop="no" min-width="150"/><el-table-column label="供应商" prop="supplierName" min-width="160" show-overflow-tooltip/><el-table-column label="已入库" prop="inCount" width="80" align="right"/><el-table-column label="待入库" prop="remaining" width="80" align="right"/></el-table></section>
<section v-if="tasks.length" class="overview-panel"><div class="panel-heading"><h2>仓储作业待办</h2><el-button v-if="canAccess('/wms/home')" link type="primary" @click="router.push('/wms/home')">仓储概览</el-button></div><div class="warehouse-task-grid"><button v-for="task in tasks" :key="task.key" @click="router.push(task.path)"><span>{{ task.title }}</span><strong>{{ task.count }}<small> 单</small></strong></button></div><div v-if="canAccess('/wms/inventory/index')" class="warehouse-stock"><div v-for="warehouse in summary.warehouses" :key="warehouse.id"><span>{{ warehouse.name }}</span><strong>{{ warehouse.quantity.toLocaleString('zh-CN') }} <small>件</small></strong></div></div></section></div>
<section v-if="visibleShortcuts.length" class="overview-panel shortcuts"><h2>常用业务入口</h2><el-button v-for="item in visibleShortcuts" :key="item.path" @click="router.push(item.path)">{{ item.title }}</el-button></section>
</div></template>
