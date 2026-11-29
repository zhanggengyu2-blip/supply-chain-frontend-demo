<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useLocalStorage } from '@vueuse/core'
import { useRoute } from 'vue-router'
import { skuSnapshot } from '@/mock/master-data'
import { aging } from '@/mock/replenishment-analysis'
import { localDay } from '@/mock/replenishment-data'
import { display, useProcurement } from '@/services/procurement'

const defaultLimits = [30, 60, 90]
const savedLimits = useLocalStorage('supply-chain-frontend-demo:wms-aging-limits', defaultLimits)
const route = useRoute()
const { db, warehouses, refresh } = useProcurement()
const reportDay = ref(localDay())
const itemId = ref<number>()
const warehouseId = ref<number>()
const categoryId = ref<number>()
const ageBand = ref<number>()
const page = ref(1)
const pageSize = 12
const detailKey = ref<string>()
const settingsOpen = ref(false)
const draftLimits = ref<Array<number | null | undefined>>([])

function validLimits(values: unknown): values is number[] {
  return Array.isArray(values) && values.length === defaultLimits.length && values.every((value, index) =>
    typeof value === 'number' && Number.isSafeInteger(value) &&
    value > (index === 0 ? 0 : Number(values[index - 1])))
}

const limits = computed(() => validLimits(savedLimits.value) ? savedLimits.value : defaultLimits)
const bands = computed(() => {
  const ends = limits.value
  return [
    ...ends.map((end, index) => ({
      label: `${index === 0 ? 0 : ends[index - 1] + 1}–${end} 天`,
      end
    })),
    { label: `${ends[ends.length - 1] + 1} 天及以上`, end: Infinity }
  ]
})
const unknownBand = defaultLimits.length + 1

const categories = computed(() => db.value.tables['erp/product-category'])
const stockedItems = computed(() => db.value.tables['wms/inventory']
  .filter(stock => stock.quantity > 0)
  .map(stock => {
    const item = db.value.tables['erp/product'].find(product => product.id === stock.skuId)
    const snapshot = skuSnapshot(db.value, stock.skuId)
    return {
      key: `${stock.skuId}/${stock.warehouseId}`,
      itemId: Number(stock.skuId),
      name: snapshot.name || `单品 #${stock.skuId}`,
      code: snapshot.code || '',
      standard: snapshot.standard,
      unit: snapshot.unit,
      categoryId: item?.categoryId,
      categoryName: categories.value.find(category => category.id === item?.categoryId)?.name,
      warehouseId: Number(stock.warehouseId),
      warehouseName: warehouses.value.find(warehouse => warehouse.id === stock.warehouseId)?.name ||
        `仓库 #${stock.warehouseId}`,
      quantity: Number(stock.quantity)
    }
  }))

const itemOptions = computed(() => [...new Map(stockedItems.value.map(item => [item.itemId, item])).values()])
const reportRows = computed(() => stockedItems.value
  .filter(item =>
    (itemId.value == null || item.itemId === itemId.value) &&
    (warehouseId.value == null || item.warehouseId === warehouseId.value) &&
    (categoryId.value == null || item.categoryId === categoryId.value))
  .map(item => {
    const age = aging(db.value, item.itemId, item.warehouseId, reportDay.value)
    const quantities: number[] = Array(bands.value.length + 1).fill(0)
    if (age.complete) {
      for (const lot of age.lots) {
        const days = lot.age
        const index = days === null ? unknownBand : bands.value.findIndex(band => days <= band.end)
        quantities[index] += lot.quantity
      }
    } else {
      // 流水结余对不上账面时，当前库存无法可靠归到具体日期。
      quantities[unknownBand] = item.quantity
    }
    return { ...item, age, quantities }
  }))
const rows = computed(() => reportRows.value.filter(row =>
  ageBand.value == null || row.quantities[ageBand.value] > 0))
const hasUnknownAge = computed(() => reportRows.value.some(row => row.quantities[unknownBand] > 0))
const pageRows = computed(() => rows.value.slice((page.value - 1) * pageSize, page.value * pageSize))
const current = computed(() => reportRows.value.find(row => row.key === detailKey.value))

watch(() => [route.query.sku, route.query.wh], ([sku, warehouse]) => {
  itemId.value = Number(sku) || undefined
  warehouseId.value = Number(warehouse) || undefined
}, { immediate: true })
watch([itemId, warehouseId, categoryId, ageBand], () => { page.value = 1 })
watch(() => rows.value.length, total => {
  page.value = Math.min(page.value, Math.max(1, Math.ceil(total / pageSize)))
})
watch(limits, () => { ageBand.value = undefined })
watch(hasUnknownAge, hasUnknown => {
  if (!hasUnknown && ageBand.value === unknownBand) ageBand.value = undefined
})

function refreshReport() {
  refresh()
  reportDay.value = localDay()
}

function openSettings() {
  draftLimits.value = [...limits.value]
  settingsOpen.value = true
}

function saveSettings() {
  if (!validLimits(draftLimits.value)) return
  savedLimits.value = [...draftLimits.value]
  page.value = 1
  settingsOpen.value = false
}
</script>

<template>
  <ContentWrap>
    <div class="aging-toolbar">
      <div class="aging-filters">
        <el-select v-model="itemId" aria-label="单品" clearable filterable placeholder="全部单品">
          <el-option
            v-for="item in itemOptions"
            :key="item.itemId"
            :label="item.code ? `${item.name} · ${item.code}` : item.name"
            :value="item.itemId"
          />
        </el-select>
        <el-select v-model="warehouseId" aria-label="仓库" clearable placeholder="全部仓库">
          <el-option v-for="warehouse in warehouses" :key="warehouse.id" :label="warehouse.name" :value="warehouse.id" />
        </el-select>
        <el-select v-model="categoryId" aria-label="商品分类" clearable placeholder="全部分类">
          <el-option v-for="category in categories" :key="category.id" :label="category.name" :value="category.id" />
        </el-select>
        <el-select v-model="ageBand" aria-label="库龄区间" clearable placeholder="全部库龄">
          <el-option v-for="(band, index) in bands" :key="band.label" :label="band.label" :value="index" />
          <el-option v-if="hasUnknownAge" label="库龄未知" :value="unknownBand" />
        </el-select>
      </div>
      <div class="aging-actions">
        <el-button type="primary" @click="openSettings">库龄分组设置</el-button>
        <el-button @click="refreshReport">刷新</el-button>
      </div>
    </div>
  </ContentWrap>

  <ContentWrap>
    <p class="aging-scope">统计日期 {{ reportDay }} · 按单品和仓库汇总 · 当前实物库存</p>
    <el-table :data="pageRows" row-key="key" border stripe empty-text="当前筛选范围内无库存">
      <el-table-column prop="code" label="单品编号" min-width="106" fixed show-overflow-tooltip />
      <el-table-column prop="name" label="单品名称" min-width="124" fixed show-overflow-tooltip />
      <el-table-column prop="standard" label="规格" min-width="80" show-overflow-tooltip />
      <el-table-column prop="categoryName" label="商品分类" min-width="96" show-overflow-tooltip />
      <el-table-column prop="warehouseName" label="仓库" min-width="108" show-overflow-tooltip />
      <el-table-column prop="unit" label="基本单位" width="84" align="center" />
      <el-table-column label="即时库存" min-width="95" align="right">
        <template #default="{ row }">{{ display(row.quantity, 6) }}</template>
      </el-table-column>
      <el-table-column
        v-for="(band, index) in bands"
        :key="band.label"
        :label="band.label"
        min-width="96"
        align="right"
      >
        <template #default="{ row }">{{ display(row.quantities[index] || null, 6) }}</template>
      </el-table-column>
      <el-table-column v-if="hasUnknownAge" label="库龄未知" min-width="96" align="right">
        <template #default="{ row }">{{ display(row.quantities[unknownBand] || null, 6) }}</template>
      </el-table-column>
      <el-table-column label="操作" width="94" fixed="right">
        <template #default="{ row }">
          <el-button link type="primary" @click="detailKey = row.key">库龄明细</el-button>
        </template>
      </el-table-column>
    </el-table>
    <el-pagination
      v-model:current-page="page"
      class="aging-pagination"
      :total="rows.length"
      :page-size="pageSize"
      layout="total, prev, pager, next"
    />
  </ContentWrap>

  <el-dialog v-model="settingsOpen" title="库龄分组设置" width="480px">
    <el-form label-width="110px">
      <el-form-item v-for="(_, index) in draftLimits" :key="index" :label="`第 ${index + 1} 段上限`">
        <el-input-number v-model="draftLimits[index]" :min="1" :precision="0" controls-position="right" />
        <span class="aging-unit">天</span>
      </el-form-item>
    </el-form>
    <p class="aging-scope">
      {{ validLimits(draftLimits) ? `超过 ${draftLimits[2]} 天的库存归入最后一段。` : '请填写三个从小到大且不重复的天数。' }}
    </p>
    <template #footer>
      <el-button @click="settingsOpen = false">取消</el-button>
      <el-button type="primary" :disabled="!validLimits(draftLimits)" @click="saveSettings">保存</el-button>
    </template>
  </el-dialog>

  <el-drawer
    :model-value="Boolean(current)"
    :title="current ? `库龄明细 · ${current.name} · ${current.warehouseName}` : '库龄明细'"
    size="min(680px, 100%)"
    @close="detailKey = undefined"
  >
    <template v-if="current">
      <p class="aging-scope">即时库存 {{ display(current.quantity, 6) }} {{ current.unit }} · 截至 {{ reportDay }}</p>
      <el-alert v-if="!current.age.complete" title="流水结余与当前库存不一致，库龄暂列为未知。" type="warning" :closable="false" />
      <template v-else>
        <p class="aging-scope">按原始入库日期和先进先出估算，调拨沿用原入库日期。</p>
        <el-table :data="current.age.lots" border>
          <el-table-column prop="no" label="来源单据" min-width="130" />
          <el-table-column prop="date" label="原始入库日期" min-width="116">
            <template #default="{ row }">{{ row.date || '未知' }}</template>
          </el-table-column>
          <el-table-column label="库龄（天）" min-width="92" align="right">
            <template #default="{ row }">{{ display(row.age) }}</template>
          </el-table-column>
          <el-table-column label="剩余数量" min-width="92" align="right">
            <template #default="{ row }">{{ display(row.quantity, 6) }}</template>
          </el-table-column>
        </el-table>
      </template>
    </template>
  </el-drawer>
</template>

<style scoped>
.aging-toolbar,
.aging-filters,
.aging-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 10px;
}

.aging-toolbar { justify-content: space-between; }
.aging-filters > .el-select { width: 134px; }
.aging-filters > .el-select:first-child { width: 210px; }
.aging-actions > .el-button + .el-button { margin-left: 0; }
.aging-scope { margin: 0 0 14px; color: var(--el-text-color-secondary); font-size: 13px; }
.aging-pagination { justify-content: flex-end; margin-top: 14px; }
.aging-unit { margin-left: 8px; }
</style>
