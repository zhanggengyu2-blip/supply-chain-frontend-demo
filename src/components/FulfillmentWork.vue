<script setup lang="ts">
import { computed, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { readFulfillment, fulfillmentAction, WORK_STAGE, CANCEL_STATE, warehouseDeadline } from '@/services/fulfillment'
import { shipTask, time } from '@/services/oms'
const props = defineProps<{ orderId: number }>()
const emit = defineEmits(['changed'])
const revision = ref(0)
const context = computed(() => (revision.value, readFulfillment(props.orderId)))
const task = computed(() => context.value?.task)
const stage = computed(() => task.value?.work.stage)
const order = computed(() => context.value?.order)
const cancellation = computed(() => order.value?.cancellation)
const stopping = computed(() => ['requested','processing'].includes(cancellation.value?.status))
const original = computed(() => context.value?.picks.find(pick => pick.type === 'original'))
const supplements = computed(() => context.value?.picks.filter(pick => pick.type === 'supplement' && pick.status === 'pending'))
const busy = ref(false)
const scanCode = ref('')
const quantity = ref<number>()
const note = ref('')
const mode = ref('aggregate')
const members = ref<number[]>([])
const panel = ref('')
const line = ref<any>()
const issueType = ref('damaged')
const skuId = ref<number>()
const wrongSkuId = ref<number>()
const wrongBin = ref('')
const disposition = ref('return')
function edit(kind: string, row?: any) {
  panel.value = kind
  line.value = row
  scanCode.value = ''
  quantity.value = row?.quantity
  note.value = ''
  skuId.value = task.value?.details[0]?.skuId
}
async function run(action: string, data: Record<string, unknown> = {}) {
  if (busy.value) return
  busy.value = true
  try {
    if (action === 'ship') await shipTask(task.value!.id)
    else await fulfillmentAction(action, props.orderId, data)
    panel.value = ''
    revision.value++
    emit('changed')
    ElMessage.success('作业记录已更新')
  } catch {
    // 请求适配层显示业务校验结果，保留当前输入。
  } finally {
    busy.value = false
  }
}
function submitPanel() {
  const scan = scanCode.value
  const fields = { scan, quantity: quantity.value, note: note.value }
  switch (panel.value) {
    case 'wave': return run('wave', { mode: mode.value, taskIds: members.value })
    case 'pick': return run('pick-line', { ...fields, allocationId: line.value.allocationId })
    case 'aggregate': return run('wave-pick', { ...fields, skuId: line.value.skuId, bin: line.value.bin })
    case 'supplement': return run('supplement', { pickId: line.value.pickId, scan })
    case 'issue': return run('review-issue', { ...fields, type: issueType.value, skuId: skuId.value, wrongSkuId: wrongSkuId.value, wrongBin: wrongBin.value })
    case 'verify': return run('verify-scan', { scan })
    case 'stop': return run('stop-scan', { scan })
    case 'return': return run('return-pick', fields)
    case 'count': return run('count-bin', { ...fields, checkId: line.value.id })
    case 'dispose': return run('dispose', { ...fields, isolationId: line.value.id, result: disposition.value })
    case 'reroute': return run('reroute-short', fields)
    case 'handoff': return run('handoff', { carrier: note.value })
  }
}
const product = (id: number) => context.value?.product(id)
const picked = computed(() => (task.value?.work.picked || []).reduce((sum: number, x: any) => sum + x.quantity, 0))
</script>

<template>
  <div v-if="context && task && order">
    <el-descriptions :column="3" border>
      <el-descriptions-item label="出库单">{{ task.no }}</el-descriptions-item>
      <el-descriptions-item label="阶段">{{ WORK_STAGE[stage || ''] }}</el-descriptions-item>
      <el-descriptions-item label="容器">{{ task.work.container }}</el-descriptions-item>
      <el-descriptions-item label="仓内截止">{{ time(warehouseDeadline(order, task.warehouseId)) }}</el-descriptions-item>
      <el-descriptions-item label="已拣良品">{{ picked }} 件</el-descriptions-item>
      <el-descriptions-item label="波次">{{ context.wave?.no || '按单拣货' }} {{ context.wave?.status === 'done' ? '· 已完成' : '' }}</el-descriptions-item>
    </el-descriptions>
    <el-alert v-if="stopping" class="mt-3" type="warning" :closable="false" :title="CANCEL_STATE[cancellation.status] + ' · ' + cancellation.note"/>
    <p v-if="cancellation?.status==='processing' && stage==='picking'">原拣货继续至复核，复核扫码后截停。</p>
    <el-space wrap class="my-3">
      <el-button v-if="stage==='awaiting' && !stopping" type="primary" :loading="busy" @click="run('accept')">确认仓库接单</el-button>
      <template v-if="stage==='ready' && !stopping">
        <el-button v-if="!context.wave" @click="edit('wave')">创建拣货波次</el-button>
        <el-button type="primary" :loading="busy" @click="run('start-pick')">开始拣货</el-button>
      </template>
      <template v-if="stage==='review' && !stopping">
        <el-button type="warning" plain @click="edit('issue')">登记复核差异</el-button>
        <el-button type="primary" @click="edit('verify')">扫码复核</el-button>
      </template>
      <el-button v-if="stage==='verified' && !stopping" type="primary" :loading="busy" @click="run('pack')">确认打包</el-button>
      <el-button v-if="stage==='packed' && !stopping" type="primary" :loading="busy" @click="run('ship')">确认出库</el-button>
      <el-button v-if="stage==='shipped' && !stopping" @click="edit('handoff')">确认承运交接</el-button>
      <el-button v-if="cancellation?.status==='processing' && stage!=='returning' && stage!=='picking'" type="danger" @click="edit('stop')">扫码截单</el-button>
      <el-button v-if="stage==='returning'" type="primary" @click="edit('return', {quantity:picked})">确认退拣回库</el-button>
      <el-button v-if="context.exceptions.some(x=>x.type==='pick_short' && x.status==='open' && x.owner==='订单运营') && !stopping" @click="edit('reroute',{quantity:picked})">全仓不足，退拣后转 OMS</el-button>
    </el-space>

    <template v-if="context.wave?.mode==='aggregate' && context.aggregate.length">
      <h4>汇总拣货</h4>
      <p>按已分配货位汇总。短拣时按承诺发货时间优先分配，同时间按订单编号分配。</p>
      <el-table :data="context.aggregate">
        <el-table-column label="商品"><template #default="{row}">{{ product(row.skuId) }}</template></el-table-column>
        <el-table-column label="货位" prop="bin"/><el-table-column label="应拣" prop="quantity"/>
        <el-table-column label="操作"><template #default="{row}"><el-button link type="primary" @click="edit('aggregate',row)">录入汇总实拣</el-button></template></el-table-column>
      </el-table>
    </template>
    <template v-if="original">
      <h4>原拣货任务 · {{ original.no }}</h4>
      <el-table :data="original.lines">
        <el-table-column label="商品"><template #default="{row}">{{ product(row.skuId) }}</template></el-table-column>
        <el-table-column label="货位" prop="bin"/><el-table-column label="应拣" prop="quantity"/>
        <el-table-column label="实拣"><template #default="{row}">{{ row.confirmedAt ? row.actual : '—' }}</template></el-table-column>
        <el-table-column label="操作"><template #default="{row}"><el-button v-if="!row.confirmedAt && stage!=='cancelled' && task.work.mode!=='aggregate'" link type="primary" @click="edit('pick',row)">录入实拣</el-button></template></el-table-column>
      </el-table>
    </template>
    <template v-if="supplements?.length && !stopping">
      <h4>待补拣</h4>
      <el-table :data="supplements.flatMap(pick=>pick.lines.filter(x=>!x.confirmedAt).map(x=>({...x,pickId:pick.id,no:pick.no})))">
        <el-table-column label="补拣单" prop="no"/><el-table-column label="商品"><template #default="{row}">{{ product(row.skuId) }}</template></el-table-column>
        <el-table-column label="货位" prop="bin"/><el-table-column label="数量" prop="quantity"/>
        <el-table-column label="操作"><template #default="{row}"><el-button link type="primary" @click="edit('supplement',row)">扫码补拣</el-button></template></el-table-column>
      </el-table>
    </template>

    <el-card v-if="panel" class="mt-3" shadow="never">
      <el-form label-width="112px" @submit.prevent>
        <template v-if="panel==='wave'">
          <el-form-item label="拣货方式"><el-select v-model="mode"><el-option label="先拣后分" value="aggregate"/><el-option label="边拣边分" value="separate"/></el-select></el-form-item>
          <el-form-item label="同仓出库单"><el-select v-model="members" multiple placeholder="选择其他已接单任务"><el-option v-for="row in context.eligibleWave" :key="row.id" :label="row.no" :value="row.id"/></el-select></el-form-item>
        </template>
        <template v-if="['verify','issue','stop','return','reroute'].includes(panel) || (panel==='pick' && task.work.mode==='separate')">
          <el-form-item label="扫描订单或容器"><el-input v-model="scanCode" :placeholder="task.work.container"/></el-form-item>
        </template>
        <el-form-item v-if="panel==='supplement'" label="扫描货位"><el-input v-model="scanCode" :placeholder="line.bin"/></el-form-item>
        <template v-if="panel==='issue'">
          <el-form-item label="差异类型"><el-select v-model="issueType"><el-option value="short" label="少货"/><el-option value="wrong" label="错货"/><el-option value="damaged" label="破损"/></el-select></el-form-item>
          <el-form-item label="应发商品"><el-select v-model="skuId"><el-option v-for="row in task.details" :key="row.id" :value="row.skuId" :label="product(row.skuId)"/></el-select></el-form-item>
          <template v-if="issueType==='wrong'">
            <el-form-item label="实扫商品"><el-select v-model="wrongSkuId" filterable><el-option v-for="row in context.products.filter(x=>x.id!==skuId)" :key="row.id" :value="row.id" :label="row.name"/></el-select></el-form-item>
            <el-form-item label="核实来源货位"><el-input v-model="wrongBin" placeholder="输入已核实来源货位"/></el-form-item>
          </template>
        </template>
        <el-form-item v-if="['pick','aggregate','issue','return','reroute','count'].includes(panel)" :label="panel==='issue'?'差异数量':panel==='count'?'实盘数量':panel==='return'||panel==='reroute'?'实物回库数量':'实际拣货数量'">
          <el-input-number v-model="quantity" :min="0" :precision="0"/>
        </el-form-item>
        <el-form-item v-if="panel==='dispose'" label="处置方式"><el-select v-model="disposition">
          <el-option v-if="line.kind!=='damaged'" value="return" label="确认实物回库"/>
          <el-option v-if="line.kind==='damaged'" value="scrap" label="核准残次报废"/>
          <el-option v-if="['short','wrong'].includes(line.kind)" value="loss" label="核准短少损失"/>
        </el-select></el-form-item>
        <el-form-item v-if="['issue','count','dispose','reroute','handoff'].includes(panel)" :label="panel==='handoff'?'承运商':'处理说明'"><el-input v-model="note"/></el-form-item>
        <el-form-item>
          <el-button @click="panel=''">返回</el-button>
          <el-button type="primary" :loading="busy" @click="submitPanel">提交作业结果</el-button>
        </el-form-item>
      </el-form>
    </el-card>
    <el-table v-if="context.checks.length" :data="context.checks" class="mt-3">
      <el-table-column label="货位核查单" prop="no"/><el-table-column label="货位" prop="bin"/><el-table-column label="发起账面" prop="bookQuantity"/><el-table-column label="核准实盘" prop="actual"/>
      <el-table-column label="处理"><template #default="{row}"><el-button v-if="row.status==='pending'" link type="primary" @click="edit('count',row)">核准盘点</el-button><span v-else>已核准</span></template></el-table-column>
    </el-table>
    <el-table v-if="context.isolation.length" :data="context.isolation" class="mt-3">
      <el-table-column label="隔离记录" prop="no"/><el-table-column label="数量" prop="quantity"/>
      <el-table-column label="类型"><template #default="{row}">{{ row.kind==='damaged'?'残次隔离':row.kind==='wrong_return'?'错货待回库':'短少待核查' }}</template></el-table-column>
      <el-table-column label="处理"><template #default="{row}"><el-button v-if="row.status==='held'" link type="primary" @click="disposition=row.kind==='damaged'?'scrap':'return';edit('dispose',row)">核准处置</el-button><span v-else>{{ row.dispositionNo }}</span></template></el-table-column>
    </el-table>
  </div>
</template>
