<script setup lang="ts">
import {computed,ref} from 'vue'
import {useRoute,useRouter} from 'vue-router'
import {aging,analyze,transfers} from '@/mock/replenishment-analysis'
import {useProcurement,display as n} from '@/services/procurement'
import AnalysisPanel from './AnalysisPanel.vue'
const props=defineProps<{mode:'erp'|'oms'|'wms'}>()
const route=useRoute(),router=useRouter(),{db,products,warehouses}=useProcurement()
const catalog=computed(()=>db.value.tables['erp/product'].filter(p=>products.value.some(active=>active.id===p.id)
 ||db.value.tables['wms/inventory'].some(r=>r.skuId===p.id&&r.quantity>0)))
const sku=ref(Number(route.query.sku)||undefined),wh=ref(Number(route.query.wh)||undefined),risk=ref(''),band=ref(''),category=ref<number>()
const current=ref<any>(),page=ref(1),size=12
const labels=['0–30天','31–60天','61–90天','91–180天','181天以上','日期未知']
const all=computed(()=>catalog.value.filter(p=>(!sku.value||sku.value===p.id)&&(!category.value||category.value===p.categoryId)).flatMap(p=>warehouses.value.filter(w=>!wh.value||wh.value===w.id).map(w=>{
 const a=analyze(db.value,p.id,w.id),age=aging(db.value,p.id,w.id)
 return {...a,age,excessAmount:age.amount!=null&&a.surplus!=null&&a.stock.physical?age.amount/a.stock.physical*a.surplus:null}
})))
const list=computed(()=>all.value.filter(r=>(!risk.value||r.risks.includes(risk.value))&&(!band.value||r.age.bands.some(b=>b.label===band.value&&b.quantity>0))))
const pageRows=computed(()=>list.value.slice((page.value-1)*size,page.value*size))
const count=(tag:string)=>new Set(list.value.filter(r=>r.risks.includes(tag)).map(r=>r.skuId)).size
const totals=computed(()=>labels.map((label,i)=>{
 const parts=list.value.map(r=>r.age.bands[i])
 return {label,qty:parts.reduce((s,b)=>s+b.quantity,0),amount:parts.every(b=>b.amount!==null)?parts.reduce((s,b)=>s+b.amount!,0):null}
}))
const highAgeValue=computed(()=>totals.value.slice(3,5).some(b=>b.amount==null)?null:totals.value.slice(3,5).reduce((s,b)=>s+b.amount!,0))
const excessValue=computed(()=>list.value.filter(r=>(r.surplus||0)>0).reduce((s,r)=>s+(r.excessAmount??0),0))
const amt=computed(()=>list.value.filter(r=>r.stock.physical>0).reduce((out,r)=>({known:out.known+(r.age.amount??0),missing:out.missing+(r.age.amount==null?1:0)}),{known:0,missing:0}))
function forecast(row:any){router.push({path:'/erp/planning/forecast',query:{sku:row.skuId,wh:row.warehouseId}})}
</script>
<template><ContentWrap><el-space wrap @change="page=1">
<el-select v-model="sku" clearable filterable placeholder="全部 SKU" style="width:190px" @change="page=1"><el-option v-for="p in catalog" :key="p.id" :label="p.name" :value="p.id"/></el-select>
<el-select v-model="wh" clearable placeholder="全部仓库" style="width:165px" @change="page=1"><el-option v-for="w in warehouses" :key="w.id" :value="w.id" :label="w.name"/></el-select>
<el-select v-model="category" clearable placeholder="全部分类" style="width:140px" @change="page=1"><el-option v-for="c in db.tables['erp/product-category']" :key="c.id" :value="c.id" :label="c.name"/></el-select>
<el-select v-if="mode!=='wms'" v-model="risk" clearable placeholder="全部风险" style="width:145px" @change="page=1"><el-option v-for="r in ['预计缺货','补货偏晚','积压风险','滞销观察','历史不足']" :key="r" :value="r"/></el-select>
<el-select v-if="mode!=='oms'" v-model="band" clearable placeholder="全部库龄" style="width:140px" @change="page=1"><el-option v-for="l in labels" :key="l" :value="l"/></el-select></el-space></ContentWrap>
<ContentWrap v-if="mode==='erp'"><el-row :gutter="18"><el-col :span="6"><el-statistic title="预计缺货 SKU 数" :value="count('预计缺货')"/></el-col><el-col :span="6"><el-statistic title="积压风险 SKU 数" :value="count('积压风险')"/></el-col><el-col :span="6"><el-statistic title="超过90天剩余件数" :value="totals[3].qty+totals[4].qty"/></el-col><el-col :span="6"><el-statistic title="已知库存成本金额（元）" :value="amt.known" :precision="2"/><small v-if="amt.missing">{{ amt.missing }} 个 SKU-仓缺少完整成本</small></el-col></el-row>
<p>超过90天库存金额 {{ n(highAgeValue) }} 元　已知超目标库存金额 {{ n(excessValue) }} 元。近30天零销量且仍有现货列入滞销观察；库存超目标且销量环比下降或预测为零时提示积压。</p>
<el-collapse><el-collapse-item title="库龄区间数量及金额"><el-table :data="totals"><el-table-column prop="label" label="库龄区间"/><el-table-column prop="qty" label="剩余数量"/><el-table-column label="数量占比"><template #default="{row}"><el-progress :percentage="Math.round(100*row.qty/(totals.reduce((s,b)=>s+b.qty,0)||1))"/></template></el-table-column><el-table-column label="库存金额"><template #default="{row}">{{ n(row.amount) }}</template></el-table-column></el-table></el-collapse-item></el-collapse></ContentWrap>
<ContentWrap><el-table :data="pageRows"><el-table-column prop="skuName" label="商品" min-width="120"/><el-table-column prop="warehouseName" label="仓库" min-width="110"/><el-table-column prop="stock.available" label="可用"/>
<template v-if="mode!=='wms'"><el-table-column prop="sales.weekly.qty" label="7天销量"/><el-table-column label="30天销量"><template #default="{row}">{{ row.sales.periods[0].qty }}</template></el-table-column><el-table-column label="日均预测"><template #default="{row}">{{ n(row.sales.daily) }}</template></el-table-column><el-table-column label="30天环比"><template #default="{row}">{{ row.sales.mom==null?'—':n(row.sales.mom*100)+'%' }}</template></el-table-column><el-table-column label="风险" min-width="125"><template #default="{row}">{{ row.risks.join('、')||'平稳' }}</template></el-table-column></template>
<template v-if="mode!=='oms'"><el-table-column label="平均库龄"><template #default="{row}">{{ n(row.age.average,1) }}</template></el-table-column><el-table-column prop="age.max" label="最大库龄"/><el-table-column label="库存金额"><template #default="{row}">{{ n(row.age.amount) }}</template></el-table-column></template>
<el-table-column label="操作" fixed="right" min-width="140"><template #default="{row}"><el-button link type="primary" @click="current=row">{{ mode==='wms'?'库龄明细':'分析明细' }}</el-button><el-button v-if="mode==='erp'&&products.some(p=>p.id===row.skuId)" link @click="forecast(row)">预测</el-button></template></el-table-column></el-table>
<el-pagination v-model:current-page="page" :total="list.length" :page-size="size" layout="total, prev, pager, next"/></ContentWrap>
<el-drawer :model-value="!!current" :title="current?.skuName+' · '+current?.warehouseName" size="78%" @close="current=undefined"><template v-if="current">
<AnalysisPanel v-if="mode!=='wms'" :a="current" :transfers="mode==='erp'?transfers(db,current.skuId,current.warehouseId,current.cut):undefined"/>
<template v-if="mode!=='oms'"><h3>剩余批次与库龄</h3><p>实物 {{ current.stock.physical }}　预占 {{ current.stock.reserved }}　已拣 {{ current.stock.picked }}　隔离 {{ current.stock.isolated }}　受限 {{ current.stock.restricted }}　合格可用 {{ current.stock.available }}</p><p>按流水先进先出估算；调拨延续原批年龄，未记录日期或成本的批次显示空值。超目标量 {{ n(current.surplus) }}，对应平均成本金额 {{ n(current.excessAmount) }} 元。</p>
<el-alert v-if="!current.age.complete" title="历史流水与当前库存未对齐，无法计算完整库龄和成本" type="warning"/>
<el-table :data="current.age.lots"><el-table-column prop="no" label="来源单据"/><el-table-column prop="date" label="原始入库日期"/><el-table-column prop="quantity" label="剩余数量"/><el-table-column prop="age" label="库龄（天）"/><el-table-column label="单位入库成本"><template #default="{row}">{{ n(row.cost) }}</template></el-table-column></el-table></template></template></el-drawer></template>
