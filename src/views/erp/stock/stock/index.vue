<template>
  <ContentWrap class="stock-query">
    <div class="report-toolbar">
      <h2>库存查询表</h2>
      <div class="toolbar-actions">
        <el-popover trigger="click" placement="bottom-end" :width="220">
          <template #reference><el-button>列设置</el-button></template>
          <el-checkbox-group v-model="optionalFields" class="column-options" aria-label="显示列">
            <el-checkbox v-for="column in optionalColumns" :key="column.field" :value="column.field">
              {{ column.label }}
            </el-checkbox>
          </el-checkbox-group>
        </el-popover>
        <el-button :loading="loading" @click="loadReport"><Icon icon="ep:refresh" /> 刷新</el-button>
        <el-button v-hasPermi="['erp:stock:export']" :disabled="!filteredRows.length || loading" @click="exportReport">
          <Icon icon="ep:download" /> 导出
        </el-button>
      </div>
    </div>

    <div class="filter-bar">
      <el-button :aria-expanded="filterOpen" aria-controls="stock-filters" @click="filterOpen = !filterOpen">
        <Icon icon="ep:filter" /> {{ filterOpen ? '收起筛选' : '展开筛选' }}
      </el-button>
      <span class="filter-summary" :title="filterSummary">{{ filterSummary }}</span>
    </div>

    <el-form id="stock-filters" v-show="filterOpen" class="filter-form" inline @submit.prevent="applyFilters">
      <el-form-item label="单品">
        <el-input v-model="draft.keyword" clearable placeholder="输入单品名称或编号" />
      </el-form-item>
      <el-form-item label="仓库">
        <el-select v-model="draft.warehouseId" clearable filterable placeholder="全部仓库">
          <el-option v-for="warehouse in warehouses" :key="warehouse.id" :label="warehouse.name" :value="warehouse.id" />
        </el-select>
      </el-form-item>
      <el-form-item>
        <el-checkbox v-model="draft.hideZero">隐藏零库存</el-checkbox>
      </el-form-item>
      <el-form-item>
        <el-button type="primary" native-type="submit">查询</el-button>
        <el-button @click="resetFilters">重置</el-button>
      </el-form-item>
    </el-form>

    <div class="report-body">
      <aside class="category-panel" aria-label="单品分类">
        <h3>单品分类</h3>
        <el-input v-model="categoryKeyword" clearable placeholder="搜索分类">
          <template #prefix><Icon icon="ep:search" /></template>
        </el-input>
        <el-tree
          ref="treeRef"
          :data="categoryTree"
          :current-node-key="categoryId"
          :expand-on-click-node="false"
          :filter-node-method="filterCategory"
          default-expand-all
          highlight-current
          node-key="id"
          @node-click="selectCategory"
        />
      </aside>

      <section class="stock-table" aria-label="即时库存明细">
        <el-table
          v-loading="loading"
          :data="pageRows"
          :empty-text="error ? '库存加载失败，请刷新后重试' : '暂无符合条件的库存记录'"
          :show-summary="filteredRows.length > 0"
          :summary-method="summarize"
          row-key="id"
          stripe
          show-overflow-tooltip
          @sort-change="changeSort"
        >
          <el-table-column
            v-for="column in visibleColumns"
            :key="column.field"
            :label="column.label"
            :prop="column.field"
            :min-width="column.width"
            :align="column.quantity ? 'right' : 'left'"
            :formatter="column.quantity ? formatQuantityCell : formatTextCell"
            sortable="custom"
          />
        </el-table>
        <div class="report-pagination">
          <Pagination
            v-model:page="page"
            v-model:limit="pageSize"
            :total="filteredRows.length"
          />
        </div>
      </section>
    </div>
  </ContentWrap>
</template>

<script setup lang="ts">
import type { ElTree, TableColumnCtx } from 'element-plus'
import { ProductCategoryApi, type ProductCategoryVO } from '@/api/erp/product/category'
import { StockApi, type StockQueryRow } from '@/api/erp/stock/stock'
import { WarehouseApi, type WarehouseVO } from '@/api/erp/stock/warehouse'
import download from '@/utils/download'
import { handleTree } from '@/utils/tree'

defineOptions({ name: 'ErpStock' })

type StockField = Exclude<keyof StockQueryRow, 'id' | 'productId' | 'warehouseId' | 'categoryId'>
type ReportColumn = { field: StockField; label: string; width: number; quantity?: boolean; optional?: boolean }
type Filters = { keyword: string; warehouseId: number | undefined; hideZero: boolean }
type CategoryNode = { id: number; label: string }
type Sort = { prop: StockField | null; order: 'ascending' | 'descending' | null }

const columns: ReportColumn[] = [
  { field: 'skuCode', label: '单品编号', width: 122 },
  { field: 'productName', label: '单品名称', width: 144 },
  { field: 'skuName', label: '规格型号', width: 116, optional: true },
  { field: 'warehouseName', label: '仓库', width: 126 },
  { field: 'unitName', label: '基本单位', width: 104 },
  { field: 'count', label: '即时库存', width: 114, quantity: true },
  { field: 'available', label: '可用库存', width: 114, quantity: true },
  { field: 'reserved', label: '预占待拣', width: 114, quantity: true, optional: true },
  { field: 'picked', label: '已拣良品', width: 114, quantity: true, optional: true },
  { field: 'isolated', label: '隔离待处置', width: 124, quantity: true, optional: true },
  { field: 'damaged', label: '其中残次', width: 114, quantity: true, optional: true },
  { field: 'restricted', label: '货位待核查', width: 124, quantity: true, optional: true },
  { field: 'categoryName', label: '单品分类', width: 126, optional: true }
]
const optionalColumns = columns.filter(column => column.optional)
const optionalFields = ref<StockField[]>(['skuName', 'reserved'])
const visibleColumns = computed(() => columns.filter(column => !column.optional || optionalFields.value.includes(column.field)))
const quantityFields = new Set(columns.filter(column => column.quantity).map(column => column.field))
const collator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })
const quantityFormat = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 3 })
const message = useMessage()

const rows = ref<StockQueryRow[]>([])
const categories = ref<ProductCategoryVO[]>([])
const warehouses = ref<WarehouseVO[]>([])
const loading = ref(false)
const error = ref(false)
const filterOpen = ref(false)
const defaults = (): Filters => ({ keyword: '', warehouseId: undefined, hideZero: false })
const draft = reactive(defaults())
const applied = ref(defaults())
const categoryId = ref(0)
const categoryKeyword = ref('')
const treeRef = ref<InstanceType<typeof ElTree>>()
const page = ref(1)
const pageSize = ref(20)
const sort = ref<Sort>({ prop: null, order: null })

const categoryTree = computed(() => [{
  id: 0,
  label: '全部单品分类',
  children: handleTree(categories.value.map(category => ({ ...category, label: category.name })))
}])
const categoriesById = computed(() => new Map(categories.value.map(category => [category.id, category])))
const filterSummary = computed(() => {
  const { warehouseId, keyword, hideZero } = applied.value
  return [
    warehouses.value.find(warehouse => warehouse.id === warehouseId)?.name || '全部仓库',
    categoriesById.value.get(categoryId.value)?.name || '全部单品分类',
    keyword && `单品 ${keyword}`,
    hideZero && '隐藏零库存'
  ].filter(Boolean).join(' · ')
})

function inCategory(id: number | undefined) {
  const selected = categoryId.value
  if (!selected) return true
  const parents = new Set<number>()
  while (id && !parents.has(id)) {
    if (id === selected) return true
    parents.add(id)
    id = categoriesById.value.get(id)?.parentId
  }
  return false
}

function compareValues(first: number | string | undefined, second: number | string | undefined) {
  if (typeof first === 'number' && typeof second === 'number') return first - second
  return collator.compare(String(first ?? ''), String(second ?? ''))
}

const filteredRows = computed(() => {
  const { keyword, warehouseId, hideZero } = applied.value
  const query = keyword.toLocaleLowerCase()
  const { prop, order } = sort.value
  return rows.value.filter(row =>
    (warehouseId === undefined || row.warehouseId === warehouseId) &&
    (!hideZero || row.count !== 0) &&
    inCategory(row.categoryId) &&
    (!query || [row.skuCode, row.productName].some(value => value?.toLocaleLowerCase().includes(query)))
  ).sort((first, second) => {
    if (prop && order) {
      const difference = compareValues(first[prop], second[prop])
      if (difference) return order === 'descending' ? -difference : difference
    }
    return compareValues(first.skuCode, second.skuCode) || first.warehouseId - second.warehouseId || first.id - second.id
  })
})
const pageRows = computed(() => filteredRows.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value))

function filterCategory(keyword: string, node: CategoryNode) {
  return !node.id || node.label.toLocaleLowerCase().includes(keyword.trim().toLocaleLowerCase())
}

function selectCategory(node: CategoryNode) {
  categoryId.value = node.id
  page.value = 1
}

function applyFilters() {
  applied.value = { ...draft, keyword: draft.keyword.trim() }
  page.value = 1
}

function resetFilters() {
  Object.assign(draft, defaults())
  selectCategory({ id: 0, label: '全部单品分类' })
  categoryKeyword.value = ''
  treeRef.value?.setCurrentKey(0)
  applyFilters()
}

function changeSort(value: Sort) {
  sort.value = value
  page.value = 1
}

function formatQuantityCell(_row: StockQueryRow, _column: unknown, value: number) {
  return Number.isFinite(value) ? quantityFormat.format(value) : '—'
}

function formatTextCell(_row: StockQueryRow, _column: unknown, value: string | undefined) {
  return value || '—'
}

function summarize({ columns: tableColumns }: { columns: TableColumnCtx<StockQueryRow>[] }) {
  const results = filteredRows.value
  const unit = results[0]?.unitName
  const sameUnit = Boolean(unit) && results.every(row => row.unitName === unit)
  return tableColumns.map((column, index) => {
    if (index === 0) return '查询合计'
    const field = column.property as StockField
    if (field === 'unitName' && sameUnit) return unit
    if (!quantityFields.has(field)) return ''
    if (!sameUnit) return '—'
    return quantityFormat.format(results.reduce((sum, row) => sum + Number(row[field]), 0))
  })
}

async function loadReport() {
  loading.value = true
  error.value = false
  try {
    const [stock, categoryList, warehouseList] = await Promise.all([
      StockApi.getStockList(),
      ProductCategoryApi.getProductCategoryList(),
      WarehouseApi.getWarehouseSimpleList()
    ])
    rows.value = stock
    categories.value = categoryList
    warehouses.value = warehouseList
    if (categoryId.value && !categoriesById.value.has(categoryId.value)) categoryId.value = 0
    if (applied.value.warehouseId && !warehouseList.some(warehouse => warehouse.id === applied.value.warehouseId)) {
      applied.value.warehouseId = draft.warehouseId = undefined
    }
    await nextTick()
    treeRef.value?.setCurrentKey(categoryId.value)
    treeRef.value?.filter(categoryKeyword.value)
    page.value = Math.min(page.value, Math.max(1, Math.ceil(filteredRows.value.length / pageSize.value)))
  } catch {
    error.value = true
  } finally {
    loading.value = false
  }
}

async function exportReport() {
  if (!filteredRows.value.length) return
  try {
    await message.exportConfirm()
  } catch {
    return
  }
  const csvCell = (value: string | number | undefined) => {
    const raw = String(value ?? '')
    const safe = typeof value === 'string' && /^\s*[=+\-@\t\r\n]/.test(raw) ? "'" + raw : raw
    return '"' + safe.replaceAll('"', '""') + '"'
  }
  const fields = visibleColumns.value
  const lines = [
    fields.map(column => csvCell(column.label)).join(','),
    ...filteredRows.value.map(row => fields.map(column => csvCell(row[column.field])).join(','))
  ]
  download.excel(new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' }), '库存查询表.csv')
}

watch(categoryKeyword, keyword => treeRef.value?.filter(keyword))
onActivated(loadReport)
</script>

<style scoped>
.report-toolbar,
.toolbar-actions,
.filter-bar {
  display: flex;
  align-items: center;
  gap: 10px;
}

.report-toolbar {
  justify-content: space-between;
  flex-wrap: wrap;
  row-gap: 12px;
  padding: 8px 10px 12px;
}

.report-toolbar h2 {
  margin: 0;
  font-size: 18px;
  font-weight: 600;
  color: var(--el-text-color-primary);
}

.toolbar-actions :deep(.el-button + .el-button) {
  margin-left: 0;
}

.toolbar-actions :deep(.el-icon),
.filter-bar :deep(.el-icon) {
  margin-right: 5px;
}

.filter-bar {
  min-width: 0;
  padding: 8px 10px 12px;
}

.filter-summary {
  overflow: hidden;
  color: var(--el-text-color-secondary);
  font-size: 13px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.filter-form {
  margin: 0 10px 12px;
  padding: 12px 12px 0;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 6px;
  background: var(--el-fill-color-light);
}

.filter-form :deep(.el-form-item) {
  margin-bottom: 12px;
  margin-right: 16px;
}

.filter-form :deep(.el-input),
.filter-form :deep(.el-select) {
  width: 188px;
}

.report-body {
  display: grid;
  grid-template-columns: 176px minmax(0, 1fr);
  gap: 12px;
  margin: 0 10px 10px;
}

.category-panel,
.stock-table {
  min-width: 0;
  border: 1px solid var(--el-border-color-lighter);
  border-radius: 6px;
}

.category-panel {
  padding: 12px;
}

.category-panel h3 {
  margin: 0 0 10px;
  font-size: 14px;
  font-weight: 600;
}

.category-panel :deep(.el-tree) {
  margin-top: 10px;
}

.category-panel :deep(.el-tree-node__content) {
  min-height: 30px;
  border-radius: 4px;
}

.stock-table {
  overflow: hidden;
}

.report-pagination {
  display: flow-root;
  overflow-x: auto;
  padding: 0 8px;
}

.column-options {
  display: grid;
  grid-template-columns: 1fr;
}

.column-options :deep(.el-checkbox) {
  margin-right: 0;
}

@media (max-width: 850px) {
  .report-body {
    grid-template-columns: minmax(0, 1fr);
  }

  .category-panel :deep(.el-tree) {
    max-height: 150px;
    overflow-y: auto;
  }
}
</style>
