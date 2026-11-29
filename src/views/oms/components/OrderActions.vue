<script setup lang="ts">
import {ref} from 'vue'
import {useRouter} from 'vue-router'
import {ElMessage} from 'element-plus'
import {fulfillmentAction} from '@/services/fulfillment'
import {omsAction,readOms} from '@/services/oms'
const props=defineProps<{order:any;hideDetail?:boolean}>(),emit=defineEmits(['changed']),router=useRouter()
const visible=ref(false),mode=ref('allocate'),note=ref(''),warehouseId=ref(1),checks=ref<any[]>([]),busy=ref(false)
const title=()=>mode.value==='allocate'?'仓库分配与下发':mode.value==='cancel'?'登记取消申请':'拦截订单'
function open(action:string){mode.value=action;note.value='';warehouseId.value=props.order.warehouseId||readOms().warehouses[0]?.id;checks.value=[];visible.value=true;if(action==='allocate')check()}
async function check(){try{checks.value=await omsAction('check-stock',props.order.id,{warehouseId:warehouseId.value})}catch{}}
async function run(action:string,data:any={}){
 if(busy.value)return
 busy.value=true
 try{
   const routing=action==='allocate'&&(props.order.caseGroup||checks.value.some(x=>!x.sufficient))
   const result=routing
     ? await fulfillmentAction('route',props.order.id,data)
     : action==='cancel'
       ? await fulfillmentAction('request-cancel',props.order.id,data)
       : await omsAction(action,props.order.id,data)
   if(action==='cancel'&&!props.hideDetail)router.push('/oms/orders/'+props.order.id)
   if(routing&&!result.selectedId)ElMessage.warning('未找到符合条件的仓库，已转人工决策')
   else if(result?.ok===false)ElMessage.warning(result.message)
   else ElMessage.success('操作成功')
   visible.value=false
   emit('changed')
 }catch{}finally{busy.value=false}
}
const productName=(id:number)=>readOms().products.find(x=>x.id===id)?.name||id
</script>
<template><span class="oms-actions">
 <el-button v-if="!hideDetail" link type="primary" @click="router.push('/oms/orders/'+order.id)">详情</el-button>
 <el-button v-if="order.status==='pending_review'" link type="primary" :loading="busy" @click="run('review')">审核</el-button>
 <el-button v-if="order.status==='approved'" link type="primary" @click="open('allocate')">分配仓库</el-button>
 <el-button v-if="!order.task?.work && !order.cancellation && ['approved','fulfilling','exception'].includes(order.status)" link type="warning" @click="open('intercept')">拦截</el-button>
 <el-button v-if="!order.task?.work && !order.cancellation && !['completed','cancelled'].includes(order.status)" link type="danger" @click="open('cancel')">取消</el-button>
 </span>
 <el-dialog v-model="visible" :title="title()" width="720px" append-to-body destroy-on-close>
  <p class="oms-dialog-order">订单：{{ order.no }}</p>
  <template v-if="mode==='allocate'"><el-form label-width="85px"><el-form-item label="履约仓库"><el-select v-model="warehouseId" @change="check"><el-option v-for="w in readOms().warehouses" :key="w.id" :value="w.id" :label="w.name"/></el-select><el-button class="ml-3" @click="check">检查库存</el-button></el-form-item></el-form>
   <el-table :data="checks" border><el-table-column label="商品" min-width="120"><template #default="{row}">{{ productName(row.skuId) }}</template></el-table-column><el-table-column label="需求" prop="required"/><el-table-column label="账面" prop="physical"/><el-table-column label="其他占用" prop="reserved"/><el-table-column label="可用" prop="available"/><el-table-column label="检查结果" width="100"><template #default="{row}"><el-tag :type="row.sufficient?'success':'danger'">{{ row.sufficient?'充足':'不足' }}</el-tag></template></el-table-column></el-table>
   <el-alert class="mt-4" :closable="false" :type="checks.some(x=>!x.sufficient)?'warning':'info'" :title="checks.some(x=>!x.sufficient)?'库存不足，下方操作将记录缺货异常，不会下发仓库。':'确认后创建关联出库任务；库存将在仓库出库时扣减。'"/>
  </template><el-input v-else v-model="note" type="textarea" :rows="4" :placeholder="mode==='cancel'?'请填写客户取消申请原因':'请填写拦截原因'"/>
  <template #footer><el-button @click="visible=false">关闭</el-button><el-button type="primary" :loading="busy" @click="run(mode,{note,warehouseId})">{{ mode==='allocate'?(checks.some(x=>!x.sufficient)?'检查候选仓并分配':'确认分配并下发'):'确认' }}</el-button></template>
 </el-dialog>
</template>
