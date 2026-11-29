<script setup lang="ts">
import {computed,ref} from 'vue'
import {useRoute} from 'vue-router'
import {useProcurement,display,stamp} from '@/services/procurement'
import {latestReports} from '@/mock/procurement-forecast'
import type {ForecastResult} from '@/mock/procurement-forecast'
import {localDay,plus} from '@/mock/replenishment-data'
import AnalysisPanel from '../AnalysisPanel.vue'
const {products,warehouses,db,write,busy}=useProcurement(), route=useRoute()
const skuFilter=ref<number>(),whFilter=ref<number>(),risk=ref(''),date=ref(''),open=ref(false)
const skus=ref<number[]>([]),whs=ref<number[]>([]),report=ref<any>(),allSku=ref(false),allWh=ref(false)
const result = ref<ForecastResult>()
const history=computed(()=>db.value.tables['plan/report'].filter(r=>r.skuId===report.value?.skuId&&r.warehouseId===report.value?.warehouseId))
const list=computed(()=>latestReports(db.value).filter(r=>(!skuFilter.value||r.skuId===skuFilter.value)&&(!whFilter.value||r.warehouseId===whFilter.value)&&(!risk.value||r.risks.includes(risk.value))&&(!date.value||localDay(r.time)===date.value)))
function select(){skus.value=[Number(route.query.sku)||skuFilter.value||products.value[0]?.id].filter(Boolean);whs.value=[Number(route.query.wh)||whFilter.value||warehouses.value[0]?.id].filter(Boolean);open.value=true}
async function start(){
 const generated = await write('forecast', {
  skus: allSku.value ? products.value.map(p => p.id) : skus.value,
  warehouses: allWh.value ? warehouses.value.map(w => w.id) : whs.value
 })
 if (!generated) return
 result.value = generated
 open.value = false
}
if(route.query.sku||route.query.create==='1')select()
</script>
<template><ContentWrap><el-space wrap><el-select v-model="skuFilter" filterable clearable placeholder="全部商品" style="width:200px"><el-option v-for="p in products" :key="p.id" :value="p.id" :label="p.name"/></el-select>
<el-select v-model="whFilter" clearable placeholder="全部仓库" style="width:170px"><el-option v-for="w in warehouses" :key="w.id" :value="w.id" :label="w.name"/></el-select>
<el-select v-model="risk" clearable placeholder="风险" style="width:145px"><el-option v-for="r in ['预计缺货','补货偏晚','提前检查采购','安全库存不足','积压风险','滞销观察','交期待确认']" :key="r" :value="r"/></el-select>
<el-date-picker v-model="date" value-format="YYYY-MM-DD" placeholder="生成日期"/><el-button type="primary" @click="select">生成采购预测</el-button></el-space></ContentWrap>
<ContentWrap v-if="result">
 <el-alert :title="'已生成 ' + result.count + ' 份报告'" :type="result.issues.length ? 'warning' : 'success'" show-icon @close="result=undefined">
  <ul v-if="result.issues.length">
   <li v-for="issue in result.issues" :key="issue.skuId + '/' + issue.warehouseId">{{ issue.reason }}</li>
  </ul>
 </el-alert>
</ContentWrap>
<ContentWrap><el-table :data="list" empty-text="尚无符合条件的报告，可选择商品和仓库生成采购预测"><el-table-column prop="skuCode" label="企业 SKU"/><el-table-column prop="skuName" label="商品"/><el-table-column prop="warehouseName" label="仓库"/><el-table-column label="未来30天销量"><template #default="{row}">{{ display(row.sales.forecast) }}</template></el-table-column><el-table-column prop="quantity" label="建议采购"/><el-table-column label="风险" min-width="145"><template #default="{row}">{{ row.risks.join('、')||'平稳' }}</template></el-table-column><el-table-column label="生成时间" min-width="155"><template #default="{row}">{{ stamp(row.time) }}<small v-if="row.refreshWarning">{{ row.refreshWarning }}</small></template></el-table-column><el-table-column label="操作"><template #default="{row}"><el-button link type="primary" @click="report=row">分析报告</el-button></template></el-table-column></el-table></ContentWrap>
<el-dialog v-model="open" title="生成采购预测" width="600px"><el-form label-width="100px">
<el-form-item label="商品 / SKU"><el-checkbox v-model="allSku">全部有效实物 SKU</el-checkbox><el-select v-model="skus" :disabled="allSku" multiple filterable><el-option v-for="p in products" :key="p.id" :value="p.id" :label="p.skuCode+' · '+p.name"/></el-select></el-form-item>
<el-form-item label="仓库"><el-checkbox v-model="allWh">全部仓库</el-checkbox><el-select v-model="whs" :disabled="allWh" multiple><el-option v-for="w in warehouses" :key="w.id" :value="w.id" :label="w.name"/></el-select></el-form-item>
<el-form-item label="预测区间">未来30天　{{ plus(localDay(),1) }} 至 {{ plus(localDay(),30) }}</el-form-item><el-form-item label="参考区间">最近三个30天　{{ plus(localDay(),-89) }} 至 {{ localDay() }}</el-form-item></el-form><template #footer><el-button @click="open=false">取消</el-button><el-button type="primary" :loading="busy" @click="start">发起预测</el-button></template></el-dialog>
<el-drawer :model-value="!!report" title="采购预测报告" size="78%" @close="report=undefined"><template v-if="report"><el-space><el-select aria-label="历史报告" :model-value="report.id" @change="id=>report=history.find(r=>r.id===id)" style="width:300px"><el-option v-for="r in history" :key="r.id" :value="r.id" :label="stamp(r.time)+' · 报告 '+r.id"/></el-select></el-space><AnalysisPanel :a="report" :transfers="report.transfers"/></template></el-drawer></template>
