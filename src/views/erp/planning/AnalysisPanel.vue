<script setup lang="ts">
import {display as n} from '@/services/procurement'
defineProps<{a:any, transfers?:any[]}>()
</script>
<template><div v-if="a">
<h3>{{ a.skuCode }} · {{ a.skuName }}　{{ a.warehouseName }}</h3>
<p>数据截止 {{ a.cut }}　预测区间 {{ a.start }} 至 {{ a.end }}</p>
<el-space wrap><el-tag v-for="risk in a.risks" :key="risk" type="warning">{{ risk }}</el-tag></el-space>
<el-descriptions border :column="3">
<el-descriptions-item label="预测销量">{{ n(a.sales.forecast) }}</el-descriptions-item>
<el-descriptions-item label="日均需求">{{ n(a.sales.daily) }}</el-descriptions-item>
<el-descriptions-item label="现货可售天数">{{ a.sales.daily===0?'无需求':n(a.daysCover) }}</el-descriptions-item>
<el-descriptions-item label="合格可用">{{ n(a.stock.available) }}</el-descriptions-item>
<el-descriptions-item label="预计首次缺货">{{ a.firstShort || (a.sales.daily==null?'历史不足':'30天内无缺货') }}</el-descriptions-item>
<el-descriptions-item label="建议采购量">{{ n(a.quantity) }}</el-descriptions-item>
<el-descriptions-item label="安全库存">{{ n(a.safety) }}</el-descriptions-item>
<el-descriptions-item label="交期内需求">{{ n(a.leadDemand) }}</el-descriptions-item>
<el-descriptions-item label="再订货点">{{ n(a.rop) }}</el-descriptions-item>
</el-descriptions>
<el-tabs>
<el-tab-pane label="销量与计算依据">
<el-table :data="[...a.sales.periods,a.sales.weekly,a.sales.month,a.sales.yearly]">
<el-table-column label="统计期"><template #default="s">{{ ['最近30天 · 50%','前30天 · 30%','再前30天 · 20%','最近7天','上自然月','去年可比30天'][s.$index] }}</template></el-table-column>
<el-table-column prop="from" label="开始日期"/><el-table-column prop="to" label="结束日期"/><el-table-column prop="qty" label="已记录销量"/></el-table>
<p>近30天环比 {{ a.sales.mom==null?'不适用':n(a.sales.mom*100)+'%' }}，同比 {{ a.sales.yoy==null?'不适用':n(a.sales.yoy*100)+'%' }}。未定仓订单 {{ a.sales.unassigned }} 张，按仓统计时排除。</p>
<p>日均需求 = 三期加权销量 ÷ 30。安全库存 = 日均 × 缓冲 {{ a.policy.buffer }} 天。交期 {{ a.policy.lead }} 天（{{ a.policy.leadSource }}，{{ a.policy.supplierName }}），检查周期 {{ a.policy.review }} 天。</p>
<p>目标库存 {{ n(a.target) }}，库存位置 {{ n(a.position) }} = 可用现货 {{ n(a.stock.available) }} + 覆盖期有效供给 {{ n(a.due) }} − 已定仓未占用订单需求 {{ n(a.onOrder) }}。可售天数只使用现货。</p>
<p>按策略计算净建议 {{ n(a.net) }}，起订量 {{ a.policy.moq }}，采购倍数 {{ a.policy.multiple }}。采购申请与 OA 审批不计入供给。历史缺货可能压低观测销量。</p>
</el-tab-pane>
<el-tab-pane label="逐日库存"><p>按日先入库，再满足预测新增需求及未覆盖的已确认订单。未定交期的已定仓订单在首日检查，已预占和已拣部分不重复扣减。未满足需求不结转。</p>
<el-table :data="a.series" max-height="410" empty-text="缺少完整三个销量周期"><el-table-column prop="date" label="日期"/>
<el-table-column v-for="[key,label] in [['opening','期初'],['incoming','可用到货'],['demand','总需求'],['committed','其中既有订单'],['closing','期末'],['short','未满足']]" :key="key" :label="label"><template #default="{row}">{{ n(row[key]) }}</template></el-table-column></el-table></el-tab-pane>
<el-tab-pane label="采购在途"><p>未明确目标仓、日期未定及已逾期的供给需重新确认交期。</p>
<el-table :data="a.supply" empty-text="无未完成采购供给"><el-table-column prop="poNo" label="采购单"/><el-table-column prop="lineId" label="行号"/><el-table-column label="目标仓"><template #default="{row}">{{ row.warehouseId?a.warehouseName:'待分配' }}</template></el-table-column><el-table-column prop="quantity" label="剩余"/><el-table-column label="预计可用"><template #default="{row}">{{ row.date||'待确认' }}</template></el-table-column></el-table></el-tab-pane>
<el-tab-pane v-if="transfers" label="多仓分析"><p>候选调入量受本仓缺口和调出仓富余量约束；请核实运输时效、费用及其他仓需求，调拨由仓储人员确认。</p>
<el-table :data="transfers"><el-table-column prop="name" label="仓库"/>
<el-table-column v-for="[key,label] in [['daily','日均'],['available','可用'],['target','目标'],['gap','缺口'],['surplus','富余'],['candidate','候选调入']]" :key="key" :label="label"><template #default="{row}">{{ n(row[key]) }}</template></el-table-column></el-table></el-tab-pane></el-tabs></div></template>
