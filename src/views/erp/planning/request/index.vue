<script setup lang="ts">
import {computed,ref,watch} from 'vue'
import {useRoute} from 'vue-router'
import {skuSnapshot} from '@/mock/master-data'
import {localDay,plus} from '@/mock/replenishment-data'
import {stamp,useProcurement} from '@/services/procurement'
const {db,products,write,busy}=useProcurement(), search=ref(''),form=ref<any>(),active=ref<number>(),review=ref<any>()
const route=useRoute()
watch(()=>route.query.id,id=>{active.value=Number(id)||undefined},{immediate:true})
const warehouseName=(id?:number)=>db.value.tables['erp/warehouse'].find(warehouse=>warehouse.id===id)?.name
const list=computed(()=>db.value.tables['plan/request'].filter(r=>(r.no+r.name+r.state).includes(search.value)))
const detail=computed(()=>list.value.find(r=>r.id===active.value)||db.value.tables['plan/request'].find(r=>r.id===active.value))
function edit(r?:any){form.value=r?{...r}:{skuId:products.value[0]?.id,quantity:1,need:plus(localDay(),7),purpose:''}}
async function save(){const id=await write('request',form.value);if(id){active.value=id;form.value=undefined}}
function node(){review.value={result:'通过',quantity:detail.value.history.at(-1).quantity,note:''}}
async function apply(){if(await write('oa',{id:active.value,...review.value}))review.value=undefined}
</script>
<template><ContentWrap><el-space><el-input v-model="search" clearable placeholder="申请编号、商品或状态"/><el-button type="primary" @click="edit()">新建采购申请</el-button></el-space></ContentWrap>
<ContentWrap><el-table :data="list" empty-text="暂无采购申请"><el-table-column prop="no" label="申请编号"/><el-table-column prop="name" label="商品"/><el-table-column prop="quantity" label="申请数量"/><el-table-column prop="need" label="需求日期"/><el-table-column prop="state" label="审批状态"/><el-table-column label="操作"><template #default="{row}"><el-button link type="primary" @click="active=row.id">查看</el-button><el-button v-if="row.state==='草稿'" link @click="edit(row)">编辑</el-button></template></el-table-column></el-table></ContentWrap>
<el-dialog :model-value="!!form" title="采购申请" width="520px" @update:model-value="v=>{if(!v)form=undefined}"><el-form v-if="form" label-width="95px"><el-form-item label="商品"><el-select v-model="form.skuId" filterable><el-option v-for="p in products" :key="p.id" :label="p.skuCode+' · '+p.name" :value="p.id"/></el-select></el-form-item><el-form-item label="申请数量"><el-input-number v-model="form.quantity" :min="1"/></el-form-item><el-form-item label="需求日期"><el-date-picker v-model="form.need" value-format="YYYY-MM-DD"/></el-form-item><el-form-item label="采购用途"><el-input v-model="form.purpose" type="textarea"/></el-form-item></el-form><template #footer><el-button :loading="busy" type="primary" @click="save">保存草稿</el-button></template></el-dialog>
<el-drawer :model-value="!!detail" :title="detail?.no" size="55%" @update:model-value="v=>{if(!v)active=undefined}"><template v-if="detail">
<h3>{{ detail.name }} · {{ detail.quantity }} {{ skuSnapshot(db, detail.skuId).unit }}</h3>
<p v-if="detail.warehouseId">需求仓库 {{ warehouseName(detail.warehouseId) || '—' }}</p>
<p>{{ detail.purpose }}　需求日期 {{ detail.need }}</p><el-tag>{{ detail.state }}</el-tag>
<h4>OA 审批记录</h4><el-table :data="detail.history"><el-table-column prop="actor" label="节点人员"/><el-table-column prop="quantity" label="确认数量"/><el-table-column prop="result" label="结果"/><el-table-column prop="note" label="意见"/><el-table-column label="处理时间"><template #default="{row}">{{ stamp(row.time) }}</template></el-table-column></el-table>
<el-button v-if="detail.state==='草稿'" type="primary" @click="write('submit',{id:active})">提交 OA</el-button><el-button v-if="detail.state==='审批中'" @click="node">录入节点结果</el-button></template></el-drawer>
<el-dialog :model-value="!!review" title="OA 节点结果" width="450px" @update:model-value="v=>{if(!v)review=undefined}"><el-form v-if="review" label-width="100px"><el-form-item label="审批结果"><el-radio-group v-model="review.result"><el-radio value="通过">通过</el-radio><el-radio value="驳回">驳回</el-radio></el-radio-group></el-form-item><el-form-item label="确认数量"><el-input-number v-model="review.quantity" :min="0"/></el-form-item><el-form-item label="审批意见"><el-input v-model="review.note" type="textarea"/></el-form-item></el-form><template #footer><el-button type="primary" @click="apply">记录结果</el-button></template></el-dialog></template>
