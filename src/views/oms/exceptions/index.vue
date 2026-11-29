<script setup lang="ts">
import {ref,computed,onActivated} from 'vue'
import {useRouter} from 'vue-router'
import { fulfillmentAction, CASES } from '@/services/fulfillment'
import {ElMessageBox, ElMessage} from 'element-plus'
import {readOms,omsAction,EXCEPTION_TYPE,time} from '@/services/oms'
const data=ref(readOms()),router=useRouter(),type=ref(''),status=ref(''),search=ref(''),page=ref(1),limit=ref(10),visible=ref(false),selected=ref<any>(),note=ref(''),resolution=ref('retry'),busy=ref(false)
onActivated(()=>{data.value=readOms()})
const caseKey=ref('A1')
const legacyTypes=['stock_shortage','stock_difference','timeout','intercept']
async function caseOrder(reset=false){
  try{
    if(reset)await ElMessageBox.confirm('重新初始化当前场景订单及其关联记录？','重新初始化',{type:'warning'})
    const result=await fulfillmentAction(reset?'reset-case':'prepare-case',undefined,{key:caseKey.value})
    router.push('/oms/orders/'+result.orderId)
  }catch{}
}
const filtered=computed(()=>data.value.exceptions.filter(x=>(!type.value||x.type===type.value)&&(!status.value||x.status===status.value)&&(!search.value||x.order?.no.includes(search.value))))
const list=computed(()=>filtered.value.slice((page.value-1)*limit.value,page.value*limit.value))
function open(record:any){selected.value=record;note.value='';resolution.value=record.type==='timeout'?'continue':'retry';visible.value=true}
async function resolve(){busy.value=true;try{await omsAction('resolve',selected.value.orderId,{exceptionId:selected.value.id,note:note.value,resolution:resolution.value});ElMessage.success('异常处理结果已记录');visible.value=false;data.value=readOms()}catch{}finally{busy.value=false}}
</script>
<template><ContentWrap><el-form inline><el-form-item label="OMS订单"><el-input v-model="search" clearable placeholder="请输入订单编号" @input="page=1"/></el-form-item><el-form-item label="异常类型"><el-select v-model="type" clearable style="width:160px" @change="page=1"><el-option v-for="(label,value) in EXCEPTION_TYPE" :key="value" :value="value" :label="label"/></el-select></el-form-item><el-form-item label="处理状态"><el-select v-model="status" clearable style="width:150px" @change="page=1"><el-option value="open" label="待处理"/><el-option value="resolved" label="已处理"/></el-select></el-form-item><el-form-item><el-button @click="data=readOms();page=1">查询</el-button><el-button @click="search='';type='';status='';page=1">重置</el-button></el-form-item></el-form></ContentWrap>
<ContentWrap title="场景订单"><el-space wrap><el-select v-model="caseKey" style="width:210px"><el-option v-for="(label,key) in CASES" :key="key" :label="key+' · '+label" :value="key"/></el-select><el-button type="primary" @click="caseOrder()">打开场景订单</el-button><el-button @click="caseOrder(true)">重新初始化当前场景</el-button></el-space></ContentWrap>
<ContentWrap><el-table :data="list" stripe><el-table-column label="关联订单" min-width="200"><template #default="{row}"><el-button link type="primary" @click="router.push('/oms/orders/'+row.orderId)">{{ row.order?.no||row.orderId }}</el-button></template></el-table-column><el-table-column label="异常类型" width="145"><template #default="{row}">{{ EXCEPTION_TYPE[row.type] }}</template></el-table-column><el-table-column label="异常原因" prop="note" min-width="240" show-overflow-tooltip/><el-table-column label="负责人" prop="owner" width="95"/><el-table-column label="状态" min-width="135"><template #default="{row}"><el-tag :type="row.status==='open'?'warning':'success'">{{ row.status==='open'?(row.progress||'待处理'):'已处理' }}</el-tag></template></el-table-column><el-table-column label="处理结果" prop="result" min-width="180"/><el-table-column label="发现时间" width="175"><template #default="{row}">{{ time(row.createTime) }}</template></el-table-column><el-table-column label="操作" fixed="right" width="90"><template #default="{row}"><el-button v-if="row.status==='open'" link type="primary" @click="legacyTypes.includes(row.type)?open(row):router.push('/oms/orders/'+row.orderId)">处理</el-button><span v-else>已关闭</span></template></el-table-column></el-table><Pagination v-model:page="page" v-model:limit="limit" :total="filtered.length"/></ContentWrap>
<el-dialog v-model="visible" title="处理订单异常" width="620px"><template v-if="selected"><p>{{ selected.order?.no }} · {{ EXCEPTION_TYPE[selected.type] }}</p><el-alert :title="selected.note" :closable="false" type="warning"/><el-form class="mt-5" label-width="90px"><el-form-item label="处理方案"><el-select v-model="resolution"><el-option value="retry" label="释放原任务，重新分配仓库"/><el-option value="continue" label="条件恢复，继续原履约方案"/><el-option value="cancel" label="取消订单并终止任务"/></el-select></el-form-item><el-form-item label="处理结果"><el-input v-model="note" type="textarea" :rows="4" placeholder="请填写核实情况、处理动作与结果"/></el-form-item></el-form></template><template #footer><el-button @click="visible=false">关闭</el-button><el-button type="primary" :loading="busy" @click="resolve">确认处理</el-button></template></el-dialog></template>
