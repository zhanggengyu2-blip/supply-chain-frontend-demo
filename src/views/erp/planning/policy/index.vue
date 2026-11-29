<script setup lang="ts">
import {computed,ref,watch} from 'vue'
import {useRoute} from 'vue-router'
import {ElMessage} from 'element-plus'
import {useProcurement} from '@/services/procurement'
import {policyFor,strategyNames} from '@/mock/replenishment-data'
import {analyze,transfers} from '@/mock/replenishment-analysis'
import AnalysisPanel from '../AnalysisPanel.vue'
const route=useRoute(), {db,products,warehouses,write,busy}=useProcurement()
const sku=ref(Number(route.query.sku)||products.value[0]?.id), warehouse=ref(warehouses.value[0]?.id)
const supplier=ref(Number(route.query.supplier)||db.value.tables['erp/supplier'][0]?.id)
const tab=ref(route.query.supplier?'vendor':route.query.sku?'analysis':'defaults')
const defaults=ref<any>({}),vendorLead=ref<number>(),relation=ref<any>({}),policy=ref<any>({})
const effective=computed(()=>policyFor(db.value,sku.value))
const a=computed(()=>analyze(db.value,sku.value,warehouse.value))
const multi=computed(()=>transfers(db.value,sku.value,warehouse.value,a.value.cut))
const relations=computed(()=>db.value.tables['plan/relation'].filter(r=>r.skuId===sku.value))
const suppliers=computed(()=>db.value.tables['erp/supplier'].filter(r=>r.status===0))
watch([db,sku,supplier],()=>{
 const t=db.value.tables
 defaults.value={...t['plan/default'][0]}
 vendorLead.value=t['plan/vendor'].find(r=>r.supplierId===supplier.value)?.lead
 relation.value={moq:1,multiple:1,...t['plan/relation'].find(r=>r.supplierId===supplier.value&&r.skuId===sku.value)}
 policy.value={strategy:'periodic',target:0,fixed:0,...t['plan/policy'].find(r=>r.skuId===sku.value)}
},{immediate:true})
async function save(action:string,data:any){if(await write(action,data))ElMessage.success('设置已保存')}
</script>
<template><ContentWrap><el-space wrap>
<span>商品 / SKU</span><el-select v-model="sku" filterable style="width:260px"><el-option v-for="p in products" :key="p.id" :value="p.id" :label="p.skuCode+' · '+p.name"/></el-select>
<span>分析仓库</span><el-select v-model="warehouse" style="width:180px"><el-option v-for="w in warehouses" :key="w.id" :value="w.id" :label="w.name"/></el-select></el-space></ContentWrap>
<ContentWrap><el-tabs v-model="tab">
<el-tab-pane name="defaults" label="企业默认参数"><el-form label-width="160px">
<el-form-item label="安全缓冲天数"><el-input-number v-model="defaults.buffer" :min="0" :max="365"/></el-form-item>
<el-form-item label="采购提前期（天）"><el-input-number v-model="defaults.lead" :min="1" :max="365"/></el-form-item>
<el-form-item label="采购检查周期（天）"><el-input-number v-model="defaults.review" :min="1" :max="365"/></el-form-item>
<el-form-item><el-button type="primary" :loading="busy" @click="save('defaults',defaults)">保存默认参数</el-button></el-form-item></el-form><p>调整后，继承企业参数的 SKU 将按新值分析。独立配置及历史报告保留原值。</p></el-tab-pane>
<el-tab-pane name="sku" label="SKU 补货策略"><el-form label-width="150px">
<el-form-item label="采购策略"><el-select v-model="policy.strategy" style="width:230px"><el-option v-for="(name,key) in strategyNames" :key="key" :value="key" :label="name"/></el-select></el-form-item>
<el-form-item label="首选供应商"><el-select v-model="policy.supplierId" clearable style="width:230px" placeholder="选择已关联供应商"><el-option v-for="r in relations" :key="r.supplierId" :value="r.supplierId" :label="suppliers.find(s=>s.id===r.supplierId)?.name"/></el-select></el-form-item>
<el-form-item label="独立缓冲天数"><el-input-number v-model="policy.buffer" :min="0" :max="365" placeholder="继承默认"/><el-button link @click="policy.buffer=null">继承企业默认</el-button></el-form-item>
<el-form-item label="独立检查周期"><el-input-number v-model="policy.review" :min="1" :max="365" placeholder="继承默认"/><el-button link @click="policy.review=null">继承企业默认</el-button></el-form-item>
<el-form-item v-if="policy.strategy==='reorder'" label="目标库存"><el-input-number v-model="policy.target" :min="1"/></el-form-item>
<el-form-item v-if="policy.strategy==='fixed'" label="固定采购量"><el-input-number v-model="policy.fixed" :min="1"/></el-form-item>
<el-form-item><el-button type="primary" @click="save('policy',{...policy,skuId:sku,supplierId:policy.supplierId||null})">保存商品策略</el-button></el-form-item></el-form>
<p>当前生效　缓冲 {{ effective.buffer }} 天 · 检查周期 {{ effective.review }} 天 · {{ effective.leadSource }} {{ effective.lead }} 天</p></el-tab-pane>
<el-tab-pane name="vendor" label="供应商与供货商品"><el-form label-width="160px">
<el-form-item label="供应商"><el-select v-model="supplier" filterable style="width:280px"><el-option v-for="s in suppliers" :key="s.id" :value="s.id" :label="s.name"/></el-select></el-form-item>
<el-form-item label="供应商默认交期"><el-input-number v-model="vendorLead" :min="1" :max="365" placeholder="使用企业默认"/><el-button @click="save('vendor',{supplierId:supplier,lead:vendorLead})">保存供应商交期</el-button></el-form-item>
<el-divider content-position="left">该供应商 × 当前 SKU</el-divider>
<el-form-item label="独立交期（天）"><el-input-number v-model="relation.lead" :min="1" :max="365" placeholder="使用供应商默认"/></el-form-item>
<el-form-item label="最小起订量"><el-input-number v-model="relation.moq" :min="1"/></el-form-item>
<el-form-item label="采购倍数"><el-input-number v-model="relation.multiple" :min="1"/></el-form-item>
<el-form-item><el-button type="primary" @click="save('relation',{...relation,supplierId:supplier,skuId:sku})">保存供货关系</el-button></el-form-item></el-form>
<el-table :data="relations"><el-table-column label="供货供应商"><template #default="{row}">{{ suppliers.find(s=>s.id===row.supplierId)?.name }}</template></el-table-column><el-table-column prop="lead" label="独立交期"/><el-table-column prop="moq" label="起订量"/><el-table-column prop="multiple" label="采购倍数"/></el-table></el-tab-pane>
<el-tab-pane name="analysis" label="销量与补货分析"><AnalysisPanel :a="a" :transfers="multi"/></el-tab-pane></el-tabs></ContentWrap></template>
