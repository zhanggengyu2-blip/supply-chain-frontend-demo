<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { useMediaQuery } from '@vueuse/core'
import { useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { localDay, plus, policyFor } from '@/mock/replenishment-data'
import { stockAlertLabels, stockAlertReport, type StockAlertRow, type StockAlertStatus } from '@/mock/stock-alert-report'
import { display, useProcurement } from '@/services/procurement'

type ListStatus = 'alerts' | 'all' | StockAlertStatus
type Filters = {
  keyword: string
  warehouseId?: number
  status: ListStatus
  considerInbound: boolean
  dates: [string, string] | null
}

const router = useRouter()
const { db, warehouses, refresh, write, busy } = useProcurement()
const pinColumns = useMediaQuery('(min-width: 1100px)')
const day = ref(localDay())
const defaultFilters = (): Filters => ({
  keyword: '',
  warehouseId: undefined,
  status: 'alerts',
  considerInbound: true,
  dates: [day.value, plus(day.value, 7)]
})
const draft = reactive(defaultFilters())
const applied = ref(defaultFilters())
const page = ref(1)
const pageSize = ref(20)
const selectedKey = ref<string>()
const creatingKey = ref<string>()
const statusOptions = [
  { value: 'alerts', label: '仅看预警' },
  { value: 'all', label: '全部单品' },
  ...Object.entries(stockAlertLabels).map(([value, label]) => ({ value, label }))
]
const thresholdFields = [
  { field: 'safety', label: '安全库存', parameter: '安全缓冲天数' },
  { field: 'minimum', label: '最小库存', parameter: '最小库存天数' },
  { field: 'maximum', label: '最大库存', parameter: '最大库存覆盖天数' }
] as const

const report = computed(() => stockAlertReport(db.value, {
  day: day.value,
  keyword: applied.value.keyword,
  warehouseId: applied.value.warehouseId,
  arrivalRange: applied.value.considerInbound ? applied.value.dates ?? undefined : undefined
}))
const filteredRows = computed(() => {
  const status = applied.value.status
  if (status === 'all') return report.value
  if (status === 'alerts') return report.value.filter(row => isWarning(row.status))
  return report.value.filter(row => row.status === status)
})
const pageRows = computed(() => filteredRows.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))
const current = computed(() => report.value.find(row => row.key === selectedKey.value))

function isLow(status: StockAlertStatus) {
  return status === 'severe' || status === 'low'
}

function isWarning(status: StockAlertStatus) {
  return isLow(status) || status === 'excess'
}

function query() {
  if (draft.considerInbound && !draft.dates?.[1]) {
    ElMessage.warning('请选择预计到货日期范围。')
    return
  }
  applied.value = {
    ...draft,
    keyword: draft.keyword.trim(),
    warehouseId: typeof draft.warehouseId === 'number' ? draft.warehouseId : undefined,
    dates: draft.dates ? [...draft.dates] : null
  }
  day.value = localDay()
  refresh()
  page.value = 1
}

function reset() {
  day.value = localDay()
  Object.assign(draft, defaultFilters())
  query()
}

function quantity(value: number | null | undefined, unit?: string) {
  return value == null ? '—' : [display(value, 6), unit].filter(Boolean).join(' ')
}

function photoSource(url: string) {
  const bundledPhoto = /^products\/([1-6])\.(?:jpg|webp)$/.exec(url)
  return bundledPhoto ? `${import.meta.env.BASE_URL}products/${bundledPhoto[1]}.jpg` : url
}

function relation(row: StockAlertRow) {
  if (row.status === 'severe') return { field: 'minimum' as const, symbol: '<' }
  if (row.status === 'low') return { field: 'safety' as const, symbol: '<' }
  if (row.status === 'excess') return { field: 'maximum' as const, symbol: '>' }
}

function warningContent(row: StockAlertRow) {
  const match = relation(row)
  if (!match) return row.status === 'unrated' ? '待计算库存阈值' : '库存处于正常范围'
  return `即时库存 ${match.symbol} ${thresholdFields.find(item => item.field === match.field)?.label}`
}

function comparisonText(row: StockAlertRow) {
  const match = relation(row)
  return match && row.thresholds
    ? `${quantity(row.comparison, row.unit)} ${match.symbol} ${quantity(row.thresholds[match.field], row.unit)}`
    : ''
}

async function createRequest(row: StockAlertRow) {
  if (busy.value || !row.canRequest || !row.thresholds || !isLow(row.status)) return
  creatingKey.value = row.key
  try {
    const id = await write('request', {
      skuId: row.itemId,
      warehouseId: row.warehouseId,
      quantity: Math.ceil(row.thresholds.safety - row.comparison),
      need: plus(day.value, policyFor(db.value, row.itemId).lead),
      purpose: `${row.warehouseName}触发${stockAlertLabels[row.status]}（${comparisonText(row)}），补至安全库存 ${quantity(row.thresholds.safety, row.unit)}。`
    })
    if (id) {
      ElMessage.success('采购申请已生成')
      await router.push({ path: '/erp/planning/request', query: { id } })
    }
  } finally {
    creatingKey.value = undefined
  }
}
</script>

<template>
  <ContentWrap>
    <el-form class="alert-filters" inline @submit.prevent="query">
      <div class="filter-fields">
        <el-form-item label="单品">
          <el-input v-model="draft.keyword" clearable placeholder="名称或编号" />
        </el-form-item>
        <el-form-item label="仓库">
          <el-select v-model="draft.warehouseId" filterable clearable placeholder="全部仓库">
            <el-option v-for="warehouse in warehouses" :key="warehouse.id" :label="warehouse.name" :value="warehouse.id" />
          </el-select>
        </el-form-item>
        <el-form-item label="库存状态">
          <el-select v-model="draft.status">
            <el-option v-for="option in statusOptions" :key="option.value" :label="option.label" :value="option.value" />
          </el-select>
        </el-form-item>
      </div>
      <div class="filter-lower">
        <div class="filter-fields">
          <el-form-item><el-checkbox v-model="draft.considerInbound">考虑采购在途</el-checkbox></el-form-item>
          <el-form-item v-if="draft.considerInbound" label="预计到货日期">
            <el-date-picker v-model="draft.dates" type="daterange" value-format="YYYY-MM-DD" start-placeholder="开始日期" end-placeholder="结束日期" />
          </el-form-item>
          <span v-if="draft.considerInbound" class="secondary">在途仅计入低库存类预警</span>
        </div>
        <div class="filter-actions">
          <el-button type="primary" native-type="submit">查询</el-button>
          <el-button @click="reset">重置</el-button>
        </div>
      </div>
    </el-form>
  </ContentWrap>

  <ContentWrap>
    <el-table
      :data="pageRows"
      :empty-text="applied.status === 'alerts' ? '当前查询范围内暂无库存预警' : '暂无符合条件的单品'"
      class="alert-table"
      row-key="key"
      max-height="max(340px, calc(100dvh - 334px))"
      scrollbar-always-on
      stripe
    >
      <el-table-column label="商品图片" width="80" align="center" :fixed="pinColumns ? 'left' : false">
        <template #default="{ row }">
          <el-image v-if="row.photo" :src="photoSource(row.photo)" :alt="row.name" class="product-photo" fit="cover" loading="lazy">
            <template #error><span class="photo-empty" aria-label="暂无商品图片">—</span></template>
          </el-image>
          <span v-else class="photo-empty" aria-label="暂无商品图片">—</span>
        </template>
      </el-table-column>
      <el-table-column label="单品编号" min-width="100" :fixed="pinColumns ? 'left' : false">
        <template #default="{ row }">
          <el-button link type="primary" @click="selectedKey = row.key">{{ row.code || '查看详情' }}</el-button>
        </template>
      </el-table-column>
      <el-table-column prop="name" label="单品名称" min-width="110" :fixed="pinColumns ? 'left' : false" show-overflow-tooltip />
      <el-table-column prop="warehouseName" label="仓库" min-width="108" show-overflow-tooltip />
      <el-table-column label="预警类型" min-width="135">
        <template #default="{ row }">
          <span v-if="isWarning(row.status)" class="alert-tag" :class="`alert-tag--${row.status}`">{{ stockAlertLabels[row.status] }}</span>
          <span v-else class="secondary">{{ stockAlertLabels[row.status] }}</span>
        </template>
      </el-table-column>
      <el-table-column label="预警内容" min-width="176">
        <template #default="{ row }">
          <div>{{ warningContent(row) }}</div>
          <div v-if="isWarning(row.status)" class="secondary">{{ comparisonText(row) }}</div>
        </template>
      </el-table-column>
      <el-table-column label="即时库存" min-width="106" align="right">
        <template #header>
          <el-tooltip content="低库存预警勾选考虑在途时，显示实物库存加符合到货范围的采购在途。">
            <span>即时库存 <Icon icon="ep:info-filled" /></span>
          </el-tooltip>
        </template>
        <template #default="{ row }">
          <strong>{{ quantity(row.comparison, row.unit) }}</strong>
          <div class="secondary">{{ row.countedInbound ? '含在途 ' + quantity(row.countedInbound, row.unit) : '不含在途' }}</div>
        </template>
      </el-table-column>
      <el-table-column label="在途库存" min-width="88" align="right">
        <template #default="{ row }">{{ quantity(row.inTransit, row.unit) }}</template>
      </el-table-column>
      <el-table-column label="预留库存" min-width="88" align="right">
        <template #default="{ row }">{{ quantity(row.reserved, row.unit) }}</template>
      </el-table-column>
      <el-table-column v-for="column in thresholdFields" :key="column.field" :label="column.label" min-width="87" align="right">
        <template #default="{ row }">{{ quantity(row.thresholds?.[column.field], row.unit) }}</template>
      </el-table-column>
      <el-table-column label="操作" width="114" :fixed="pinColumns ? 'right' : false">
        <template #default="{ row }">
          <el-button
            v-if="row.canRequest && isLow(row.status)"
            link type="primary"
            :disabled="busy"
            :loading="creatingKey === row.key"
            @click="createRequest(row)"
          >生成采购申请</el-button>
          <span v-else class="secondary">—</span>
        </template>
      </el-table-column>
    </el-table>
    <Pagination v-model:page="page" v-model:limit="pageSize" :total="filteredRows.length" />
  </ContentWrap>

  <el-drawer
    :model-value="Boolean(current)"
    title="库存预警详情"
    size="min(660px, 100%)"
    @update:model-value="value => { if (!value) selectedKey = undefined }"
  >
    <template v-if="current">
      <el-descriptions :column="2" border>
        <el-descriptions-item label="单品名称">{{ current.name }}</el-descriptions-item>
        <el-descriptions-item label="单品编号">{{ current.code || '—' }}</el-descriptions-item>
        <el-descriptions-item label="仓库">{{ current.warehouseName }}</el-descriptions-item>
        <el-descriptions-item label="预测日均销量">{{ current.daily === null ? '—' : display(current.daily, 6) + ' ' + (current.unit || '') + '/天' }}</el-descriptions-item>
        <el-descriptions-item label="仓内实物库存">{{ quantity(current.physical, current.unit) }}</el-descriptions-item>
        <el-descriptions-item label="计入预警的采购在途">{{ quantity(current.countedInbound, current.unit) }}</el-descriptions-item>
      </el-descriptions>
      <h3 class="detail-heading">阈值计算</h3>
      <el-alert v-if="current.daily === null" title="销量历史不足，暂无法计算库存阈值。" type="info" :closable="false" />
      <template v-else>
        <p class="secondary">预测日均销量 × 本仓对应天数，结果向上取整。</p>
        <el-table :data="thresholdFields" border>
          <el-table-column prop="label" label="库存阈值" min-width="100" />
          <el-table-column label="仓库参数" min-width="184">
            <template #default="{ row }">{{ row.parameter }} {{ current.days[row.field] }} 天</template>
          </el-table-column>
          <el-table-column label="计算结果" min-width="104" align="right">
            <template #default="{ row }">{{ quantity(current.thresholds?.[row.field], current.unit) }}</template>
          </el-table-column>
        </el-table>
      </template>
    </template>
  </el-drawer>
</template>

<style scoped>
.filter-fields,
.filter-actions,
.filter-lower {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px 16px;
}

.filter-lower { margin-top: 14px; justify-content: space-between; }
.filter-actions { margin-left: auto; gap: 8px; }
.filter-actions :deep(.el-button + .el-button) { margin-left: 0; }
.alert-filters :deep(.el-form-item) { margin: 0; }
.alert-filters :deep(.el-select),
.alert-filters :deep(.el-input) { width: 170px; }
.alert-filters :deep(.el-date-editor) { width: min(278px, 76vw); }
.alert-table :deep(.el-table__row .el-table__cell) { padding: 9px 0; }
.alert-table :deep(.el-table__header-wrapper .cell) { white-space: nowrap; }
.secondary { color: var(--el-text-color-secondary); font-size: 12px; line-height: 1.55; }
.alert-tag { display: inline-block; padding: 4px 8px; border-radius: 4px; font-size: 12px; font-weight: 600; white-space: nowrap; }
.alert-tag--severe { background: #fce8e9; color: #a62733; }
.alert-tag--low { background: #fff0d7; color: #8a500d; }
.alert-tag--excess { background: #e7f0fd; color: #24589e; }
.product-photo, .photo-empty { width: 42px; height: 42px; border-radius: 5px; vertical-align: middle; }
.photo-empty { display: inline-grid; place-items: center; background: var(--el-fill-color-light); color: var(--el-text-color-secondary); }
.detail-heading { margin: 22px 0 6px; font-size: 15px; font-weight: 600; }
</style>
