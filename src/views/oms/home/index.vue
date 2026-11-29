<script setup lang="ts">
import {ref,computed,onActivated} from 'vue'
import {useRouter} from 'vue-router'
import {ElMessage} from 'element-plus'
import {readOms,omsAction,ORDER_STATUS,time} from '@/services/oms'
import StatusTag from '../components/StatusTag.vue'
const data=ref(readOms()),router=useRouter(),refresh=()=>data.value=readOms()
onActivated(refresh)
const cards=computed(()=>['pending_review','approved','fulfilling','completed','exception','intercepted'].map(status=>({status,label:ORDER_STATUS[status],value:data.value.counts[status]})))
async function scan(){try{const result=await omsAction('scan-timeout');refresh();ElMessage.info(`本次发现 ${result.count} 笔履约超时订单`)}catch{}}
const recent=computed(()=>[...data.value.orders].sort((a,b)=>(b.updateTime||b.createTime)-(a.updateTime||a.createTime)).slice(0,8))
</script>
<template><div class="overview-toolbar"><span>订单履约运行情况</span><div><el-button @click="router.push('/oms/exceptions')">异常管理</el-button><el-button @click="scan">检查履约超时</el-button><el-button @click="refresh">刷新</el-button></div></div><div class="metric-grid oms-metrics"><button v-for="card in cards" :key="card.status" class="metric" @click="router.push({path:'/oms/orders',query:{status:card.status}})"><div class="metric-label">{{ card.label }}</div><div class="metric-value">{{ card.value }}<small>单</small></div></button></div><ContentWrap title="近期订单履约情况"><el-table :data="recent"><el-table-column label="订单编号" min-width="200"><template #default="{row}"><el-button type="primary" link @click="router.push('/oms/orders/'+row.id)">{{ row.no }}</el-button></template></el-table-column><el-table-column label="渠道" prop="channel"/><el-table-column label="客户" prop="customerName" min-width="150"/><el-table-column label="履约仓库" prop="warehouseName"/><el-table-column label="状态"><template #default="{row}"><StatusTag :status="row.status"/></template></el-table-column><el-table-column label="更新时间" width="175"><template #default="{row}">{{ time(row.updateTime) }}</template></el-table-column></el-table></ContentWrap></template>
