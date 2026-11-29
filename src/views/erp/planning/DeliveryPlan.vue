<script setup lang="ts">
import {computed,ref} from 'vue'
import {useProcurement,stamp} from '@/services/procurement'
import {orderDay,plus,policyFor} from '@/mock/replenishment-data'
import {ElMessage} from 'element-plus'
const {db,warehouses,write,refresh}=useProcurement(),poId=ref<number>(),lineId=ref<number>(),batches=ref<any[]>([])
const po=computed(()=>db.value.tables['erp/purchase-order'].find(p=>p.id===poId.value))
const line=computed(()=>po.value?.items.find((l:any)=>l.id===lineId.value))
function select(id:number){lineId.value=id;batches.value=JSON.parse(JSON.stringify(line.value?.batches||[]))}
function open(id:number){refresh();poId.value=id;select(po.value?.items[0]?.id)}
defineExpose({open})
function add(){
 const historic=line.value.inCount-(line.value.batches||[]).reduce((n:number,b:any)=>n+b.received,0)
 const date=plus(orderDay(po.value!.orderTime),policyFor(db.value,line.value.productId,po.value!.supplierId).lead)
 batches.value.push({warehouseId:warehouses.value[0]?.id,initial:date,latest:date,received:0,closed:0,quantity:Math.max(0,line.value.count-historic-batches.value.reduce((n,b)=>n+b.quantity,0))})
}
async function save(){if(await write('schedule',{poId:poId.value,lineId:lineId.value,batches:batches.value})){select(lineId.value!);ElMessage.success('交货计划已更新')}}
</script>
<template><el-drawer :model-value="!!po" size="90%" title="采购交货计划" @close="poId=undefined"><template v-if="po&&line"><h3>{{ po.no }}</h3><el-select :model-value="lineId" @change="select" style="width:290px"><el-option v-for="l in po.items" :key="l.id" :value="l.id" :label="(db.tables['erp/product'].find(p=>p.id===l.productId)?.name||l.productId)+' · 行 '+l.id"/></el-select>
<p>订购 {{ line.count }}　已合格入库 {{ line.inCount||0 }}　尚未入库或关闭 {{ line.count-(line.inCount||0)-batches.reduce((s,b)=>s+(b.closed||0),0) }}</p>
<el-table :data="batches"><el-table-column label="目标仓" min-width="145"><template #default="{row}"><el-select v-model="row.warehouseId" :disabled="row.received>0"><el-option v-for="w in warehouses" :key="w.id" :label="w.name" :value="w.id"/></el-select></template></el-table-column>
<el-table-column label="计划数量" width="125"><template #default="{row}"><el-input-number v-model="row.quantity" :controls="false" :min="0" style="width:100%"/></template></el-table-column>
<el-table-column prop="initial" label="初始预计可用" width="125"/>
<el-table-column v-for="[key,label] in [['promised','承诺到仓'],['latest','最新预计可用']]" :key="key" :label="label" width="162"><template #default="{row}"><el-date-picker v-model="row[key]" value-format="YYYY-MM-DD" style="width:145px"/></template></el-table-column>
<el-table-column prop="received" label="合格入库" width="90"/><el-table-column label="关闭量" width="95"><template #default="{row}"><el-input-number v-model="row.closed" :min="0" :controls="false" style="width:78px"/></template></el-table-column><el-table-column label="操作" width="80"><template #default="{row,$index}"><el-button v-if="!row.id" link @click="batches.splice($index,1)">移除</el-button></template></el-table-column></el-table>
<el-space><el-button @click="add">增加交货批次</el-button><el-button type="primary" @click="save">保存交货计划</el-button></el-space>
<p>未排期或日期不明的数量不会进入逐日推演。仓库完成收货时，按目标仓及预计日期先后核销批次。</p>
<h4>分批入库与交期调整记录</h4><div v-for="b in line.batches||[]" :key="b.id"><strong>批次 {{ b.id }}</strong><p v-for="(h,i) in b.history" :key="i">{{ stamp(h.time) }}　承诺到仓 {{ h.promised||'待定' }}　预计可用 {{ h.latest||'待定' }}　计划 {{ h.quantity }}　关闭 {{ h.closed }}</p><p v-for="r in b.receipts||[]" :key="r.id">{{ r.no }}　实际合格入库 {{ stamp(r.time) }}　数量 {{ r.quantity }}</p></div>
</template></el-drawer></template>
