<script setup lang="ts">
import {computed, onActivated, onDeactivated, ref} from 'vue'
import {useRouter} from 'vue-router'
import {ElMessage} from 'element-plus'
import {fulfillmentAction, readFulfillment, CANCEL_STATE, WORK_STAGE, promisedAt, warehouseDeadline} from '@/services/fulfillment'
import {time} from '@/services/oms'
const props = defineProps<{order: any}>()
const emit = defineEmits(['changed'])
const router = useRouter()
const primary = ref(props.order.preferredWarehouseId || 1)
const maxExtraFreight = ref<number>(props.order.maxExtraFreight ?? 10)
const manualWarehouse = ref<number>()
const context = computed(() => readFulfillment(props.order.id, primary.value, maxExtraFreight.value))
const route = computed(() => context.value?.routes[0])
const request = computed(() => props.order.cancellation)
const task = computed(() => context.value?.task)
const event = computed(() => context.value?.events[0])
const now = ref(Date.now())
const deadline = computed(() => warehouseDeadline(props.order, props.order.warehouseId || Number(primary.value)))
const minutes = computed(() => Math.ceil((deadline.value - now.value) / 60000))
const timing = computed(() => props.order.timingResult)
const risk = computed(() => context.value?.exceptions.find(x => x.type==='deadline_risk'))
const showRoute = ref(false)
const panel = ref('')
const note = ref('')
const busy = ref(false)
let clock: ReturnType<typeof setInterval>
onActivated(() => {
  now.value=Date.now()
  clock=setInterval(() => {
    now.value=Date.now()
    if (event.value?.status==='failed' && now.value-event.value.shippedAt>=15000 && !busy.value) void run('auto-compensate')
  }, 1000)
})
onDeactivated(() => clearInterval(clock))
function edit(action: string) {
  panel.value = action
  note.value = ''
}
async function run(action: string, data: Record<string, unknown> = {}) {
  if (busy.value) return
  busy.value = true
  try {
    const result = await fulfillmentAction(action, props.order.id, data)
    emit('changed')
    panel.value = ''
    if (['route','approve-route'].includes(action) && result.selectedId) showRoute.value=false
    if (['compensate','auto-compensate'].includes(action) && result?.status==='manual') ElMessage.warning('单据核对发现冲突，已转人工核查')
    else if (action==='route' && !result.selectedId) ElMessage.warning('没有符合自动规则的仓库，已转人工决策')
    else ElMessage.success('履约记录已更新')
  } catch {
    // 业务请求统一反馈校验原因。
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <ContentWrap v-if="context" title="履约协同">
    <el-descriptions :column="3" border>
      <el-descriptions-item label="承诺发货">{{ time(promisedAt(order)) }}</el-descriptions-item>
      <el-descriptions-item label="仓内最晚出库">{{ time(deadline) }}</el-descriptions-item>
      <el-descriptions-item label="时效状态">
        <template v-if="timing">{{ timing.overdue?'超时出库':'按时出库' }} · {{ time(timing.shippedAt) }}</template>
        <span v-else-if="order.status==='completed'||order.status==='cancelled'">履约已结束</span>
        <el-tag v-else :type="minutes<0?'danger':minutes<=60?'warning':'success'">{{ minutes<0?'已超时 '+(-minutes)+' 分钟':'剩余 '+minutes+' 分钟' }}</el-tag>
      </el-descriptions-item>
      <el-descriptions-item label="当前作业">{{ WORK_STAGE[task?.work?.stage] || (task?'仓库简式作业':'待下发') }}</el-descriptions-item>
      <el-descriptions-item label="截单状态">{{ CANCEL_STATE[request?.status] || '无申请' }} {{ request?.no||'' }}</el-descriptions-item>
      <el-descriptions-item label="出库回传">{{ event ? (event.status==='applied'?'已同步':event.status==='manual'?'待人工核查':'WMS 已出库 · OMS 待更新') : '—' }}</el-descriptions-item>
    </el-descriptions>
    <p v-if="request?.note">{{ request.note }} {{ request.result || request.followUp || '' }}</p>
    <p v-if="risk">{{ risk.progress }} · {{ risk.notification }}</p>
    <el-space wrap class="mt-3">
      <el-button v-if="order.status==='approved'||context.exceptions.some(x=>x.type==='reroute'&&x.progress==='待人工决策')" type="primary" @click="showRoute=true">规则分仓</el-button>
      <el-button v-if="order.peerOrderId" @click="router.push('/oms/orders/'+order.peerOrderId)">查看同波次候选订单</el-button>
      <el-button v-if="order.status!=='cancelled' && (!request||request.status==='rejected')" type="warning" plain @click="edit('request-cancel')">登记客户取消申请</el-button>
      <template v-if="request?.status==='requested'">
        <el-button type="danger" :loading="busy" @click="run('confirm-cancel')">确认申请并下达截单</el-button>
        <el-button @click="edit('reject-cancel')">驳回取消申请</el-button>
      </template>
      <el-button v-if="request?.status==='failed'&&!request.result&&task?.work?.stage==='handed'" @click="edit('carrier')">登记物流拦截结果</el-button>
      <el-button v-if="minutes<=60&&!timing&&!risk&&!['completed','cancelled'].includes(order.status)" type="warning" plain @click="edit('notify-risk')">通知订单运营</el-button>
      <el-button v-if="risk?.progress==='待运营确认'" @click="edit('acknowledge-risk')">运营确认处理</el-button>
      <el-button v-if="event && event.status!=='applied'" type="primary" :loading="busy" @click="run('compensate')">核对出库事实并补偿</el-button>
      <el-button v-if="event?.status==='manual'" @click="edit('sync-investigation')">记录人工核查</el-button>
    </el-space>
    <el-table v-if="context.fulfillments.length" :data="context.fulfillments" class="mt-3">
      <el-table-column label="履约单" prop="no"/>
      <el-table-column label="履约仓"><template #default="{row}">{{ context.warehouse(row.warehouseId) }}</template></el-table-column>
      <el-table-column label="仓储作业状态"><template #default="{row}">{{ WORK_STAGE[row.status] }}</template></el-table-column>
      <el-table-column label="OMS 履约结果"><template #default="{row}">{{ row.omsStatus==='completed'?'已完成':WORK_STAGE[row.omsStatus] }}</template></el-table-column>
    </el-table>
    <el-collapse v-if="event||route||context.stockLog.length||context.reviews.length" class="mt-3">
      <el-collapse-item v-if="route" title="分仓决策记录">
        <div v-for="record in context.routes" :key="record.id">
          <p>{{ record.no }} · 原仓 {{ context.warehouse(record.primaryId) }} · 目标仓 {{ context.warehouse(record.selectedId) }} {{ record.approvalNote }}</p>
          <ul><li v-for="candidate in record.candidates" :key="candidate.warehouseId">{{ candidate.name }} · {{ candidate.reasons.join('、') || '通过' }} · 运费 ¥{{ candidate.cost }}</li></ul>
        </div>
      </el-collapse-item>
      <el-collapse-item v-if="event" title="出库事件与回传记录">
        <p>{{ event.no }} · 出库时间 {{ time(event.shippedAt) }} · 处理 {{ event.attempts }} 次</p>
        <p v-for="(entry,index) in event.logs" :key="index">{{ time(entry.time) }} {{ entry.result }}</p>
      </el-collapse-item>
      <el-collapse-item v-if="context.reviews.length" title="复核记录">
        <p v-for="record in context.reviews" :key="record.id">{{ record.no }} · {{ record.status==='passed'?'复核通过':record.note }} · {{ record.container }}</p>
      </el-collapse-item>
      <el-collapse-item v-if="context.stockLog.length" title="库存状态流水">
        <el-table :data="context.stockLog">
          <el-table-column label="动作" prop="action"/><el-table-column label="数量" prop="quantity"/>
          <el-table-column label="原位置 / 状态" prop="from"/><el-table-column label="目标位置 / 状态" prop="to"/>
          <el-table-column label="依据" prop="linkedNo"/><el-table-column label="作业岗位" prop="operator"/>
          <el-table-column label="时间"><template #default="{row}">{{time(row.time)}}</template></el-table-column>
        </el-table>
      </el-collapse-item>
    </el-collapse>
  </ContentWrap>
  <el-dialog v-if="context" v-model="showRoute" title="仓库分配与履约校验" width="min(980px, 94vw)" append-to-body>
    <el-form inline><el-form-item label="原分配仓库">
      <el-select v-model="primary" :disabled="order.status!=='approved'" style="width:190px"><el-option v-for="row in context.warehouses" :key="row.id" :value="row.id" :label="row.name"/></el-select>
    </el-form-item><el-form-item label="额外运费上限（元）"><el-input-number v-model="maxExtraFreight" :min="0" :max="100000" :precision="2" :disabled="order.status!=='approved'"/></el-form-item></el-form>
    <el-table :data="context.candidates">
      <el-table-column label="仓库" prop="name" width="140"/>
      <el-table-column label="可用 / 需求" min-width="130"><template #default="{row}"><div v-for="item in row.inventory" :key="item.skuId">{{ context.product(item.skuId) }} · {{ item.available }}/{{ item.quantity }}</div></template></el-table-column>
      <el-table-column label="预计可出库" min-width="155"><template #default="{row}">{{ time(row.readyAt) }}</template></el-table-column>
      <el-table-column label="增量运费 / 贡献" width="135"><template #default="{row}">¥{{ row.extra }} / ¥{{ row.margin }}</template></el-table-column>
      <el-table-column label="判断" min-width="190"><template #default="{row}">{{ row.reasons.join('、') || '符合条件' }}</template></el-table-column>
    </el-table>
    <el-form v-if="order.status==='exception'" class="mt-4" label-width="100px">
      <el-form-item label="人工选择"><el-select v-model="manualWarehouse"><el-option v-for="row in context.candidates.filter(x=>x.eligible)" :key="row.warehouseId" :value="row.warehouseId" :label="row.name"/></el-select></el-form-item>
      <el-form-item label="处理依据"><el-input v-model="note" type="textarea"/></el-form-item>
    </el-form>
    <template #footer>
      <el-button @click="showRoute=false">关闭</el-button>
      <el-button v-if="order.status==='approved'" type="primary" :loading="busy" @click="run('route',{warehouseId:primary,maxExtraFreight})">执行规则分仓</el-button>
      <el-button v-else-if="order.status==='exception'" type="primary" :disabled="!manualWarehouse" :loading="busy" @click="run('approve-route',{warehouseId:manualWarehouse,note})">确认人工分仓</el-button>
    </template>
  </el-dialog>
  <el-dialog :model-value="!!panel" title="登记履约处理" width="540px" append-to-body @close="panel=''">
    <el-form label-width="100px"><el-form-item label="原因及依据"><el-input v-model="note" type="textarea" :rows="3"/></el-form-item></el-form>
    <template #footer>
      <el-button @click="panel=''">关闭</el-button>
      <template v-if="panel==='carrier'">
        <el-button @click="run('carrier-result',{note,stopped:false})">未能拦截，转售后</el-button>
        <el-button type="primary" @click="run('carrier-result',{note,stopped:true})">承运商确认拦截</el-button>
      </template>
      <el-button v-else type="primary" :loading="busy" @click="run(panel,{note})">提交记录</el-button>
    </template>
  </el-dialog>
</template>
