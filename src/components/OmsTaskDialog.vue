<script setup lang="ts">
import FulfillmentWork from './FulfillmentWork.vue'
import {fulfillmentAction} from '@/services/fulfillment'
import {ref} from 'vue'
import {useRouter} from 'vue-router'
import {ElMessage,ElMessageBox} from 'element-plus'
import {readOms,omsAction,shipTask,STAGES} from '@/services/oms'
const visible=ref(false),order=ref<any>(),busy=ref(false),router=useRouter(),emit=defineEmits(['changed'])
function load(id:number){order.value=readOms().orders.find(x=>x.taskId===id)}
function open(taskId:number){load(taskId);visible.value=true}
defineExpose({open})
async function run(action:string){busy.value=true;try{const result=action==='ship'?await shipTask(order.value.taskId):await omsAction(action,order.value.id);if(result?.ok===false)ElMessage.warning(result.message);else ElMessage.success('作业状态已更新');load(order.value.taskId);emit('changed')}catch{}finally{busy.value=false}}
async function enableWork(){
  try{
    await fulfillmentAction('enable-work',order.value.id)
    load(order.value.taskId)
    emit('changed')
  }catch{}
}
async function report(){try{const {value}=await ElMessageBox.prompt('请填写现场差异情况。','报告库存差异',{inputValidator:v=>!!v?.trim()||'请填写差异情况',confirmButtonText:'提交',cancelButtonText:'取消'});await omsAction('report-difference',order.value.id,{note:value});load(order.value.taskId);emit('changed')}catch{}}
</script>
<template><el-dialog v-model="visible" title="仓储作业处理" width="min(960px, 94vw)" destroy-on-close append-to-body><FulfillmentWork v-if="order?.task?.work" :key="order.taskId" :order-id="order.id" @changed="emit('changed')"/><template v-else-if="order"><el-descriptions :column="2" border><el-descriptions-item label="出库任务">{{ order.task.no }}</el-descriptions-item><el-descriptions-item label="OMS订单">{{ order.no }}</el-descriptions-item><el-descriptions-item label="仓库">{{ order.warehouseName }}</el-descriptions-item><el-descriptions-item label="作业阶段">{{ STAGES[order.task.omsStage] }}</el-descriptions-item></el-descriptions>
<el-steps class="oms-steps" :active="['released','picked','verified','shipped'].indexOf(order.task.omsStage)" finish-status="success"><el-step title="任务下发"/><el-step title="拣货确认"/><el-step title="复核确认"/><el-step title="出库反馈"/></el-steps>
<el-table :data="order.items"><el-table-column label="商品" prop="productName"/><el-table-column label="SKU" prop="skuCode"/><el-table-column label="数量" prop="quantity"/></el-table>
<el-alert v-if="order.status!=='fulfilling' && order.status!=='completed'" class="mt-4" type="warning" :closable="false" title="关联订单已暂停，请先在OMS处理异常或取消订单。"/>
</template><el-empty v-else description="未找到关联订单"/><template #footer><el-button v-if="order" @click="visible=false;router.push('/oms/orders/'+order.id)">查看订单</el-button><template v-if="order?.status==='fulfilling' && !order.task.work"><el-button v-if="order.task.omsStage==='released'" @click="enableWork">启用货位作业</el-button><el-button type="warning" plain @click="report">报告差异</el-button><el-button v-if="order.task.omsStage==='released'" type="primary" :loading="busy" @click="run('pick')">确认拣货</el-button><el-button v-if="order.task.omsStage==='picked'" type="primary" :loading="busy" @click="run('verify')">确认复核</el-button><el-button v-if="order.task.omsStage==='verified'" type="primary" :loading="busy" @click="run('ship')">确认出库</el-button></template><el-button @click="visible=false">关闭</el-button></template></el-dialog></template>
