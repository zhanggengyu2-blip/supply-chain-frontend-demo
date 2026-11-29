<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage, ElMessageBox } from 'element-plus'
import { compositionPaths, getBundleStock, getRelation, listCatalog, listRelations, listWarehouses, previewBundle,
  relationsForSku, skuLabel, stateLabel, stateTone, writeRelation,
  type BundleStock, type CatalogSku, type ComponentLine, type Kind, type Relation, type WarehouseChoice } from '@/services/composition'
import RelationSkuTable from './RelationSkuTable.vue'

const props = defineProps<{ kind: Kind }>()
const route = useRoute()
const router = useRouter()
const isBom = computed(() => props.kind === 'bom')
const ownerLabel = computed(() => isBom.value ? '成品 SKU' : '销售 SKU')
const quantityLabel = computed(() => isBom.value ? '单位用量' : '每套用量')
const records = ref<Relation[]>([])
const catalog = ref<CatalogSku[]>([])
const warehouses = ref<WarehouseChoice[]>([])
const virtualIds = ref<number[]>([])
const keyword = ref('')
const state = ref('')
const page = ref(1)
const limit = ref(10)
const loading = ref(false)
const saving = ref(false)
const detailVisible = ref(false)
const editVisible = ref(false)
const detail = ref<Relation>()
const history = ref<Relation[]>([])
const usedIn = ref<Relation[]>([])
const form = ref<{ id?: number; skuId?: number; remark: string; items: ComponentLine[] }>({ remark:'', items:[] })
const warehouseId = ref<number>()
const stock = ref<BundleStock>()
const filtered = computed(() => {
  const term = keyword.value.trim().toLowerCase()
  return records.value.filter(row => (!state.value || row.status === state.value)
    && [row.code,row.sku.code,row.sku.name].some(text => text?.toLowerCase().includes(term)))
})
const visibleRows = computed(() => filtered.value.slice((page.value-1)*limit.value,page.value*limit.value))
const availableStates = computed(() => isBom.value ? ['draft','published','retired'] : ['enabled','disabled'])
const defaultWarehouse = () => warehouses.value.find(row => row.defaultStatus)?.id ?? warehouses.value[0]?.id

async function refresh() {
  loading.value = true
  try {
    const [data, skus, stockrooms, bundles] = await Promise.all([
      listRelations(props.kind), listCatalog(), listWarehouses(), isBom.value ? listRelations('bundle') : Promise.resolve([])
    ])
    records.value = data
    catalog.value = skus
    warehouses.value = stockrooms
    virtualIds.value = (isBom.value ? bundles : data).map(row => row.skuId)
    if ((page.value-1)*limit.value >= filtered.value.length) page.value = 1
  } finally { loading.value = false }
}

async function openDetail(id: number) {
  const row = await getRelation(props.kind,id)
  if (isBom.value) {
    const related = await relationsForSku(row.skuId)
    history.value = related.produced.sort((a,b)=>(b.version ?? 0)-(a.version ?? 0))
    usedIn.value = related.usedIn
  }
  detail.value = row
  warehouseId.value = defaultWarehouse()
  stock.value = undefined
  detailVisible.value = true
  if (!isBom.value) await loadStock()
}

function openEditor(row?: Relation) {
  form.value = row ? { id:row.id, skuId:row.skuId, remark:row.remark || '', items:row.items.map(({skuId,quantity})=>({skuId,quantity})) }
    : { remark:'',items:[{quantity:1}] }
  detailVisible.value = false
  warehouseId.value = defaultWarehouse()
  stock.value = undefined
  editVisible.value = true
}

async function loadStock() {
  stock.value = undefined
  if (detail.value && warehouseId.value) stock.value = await getBundleStock(detail.value.id,warehouseId.value)
}

async function preview() {
  stock.value = undefined
  if (!warehouseId.value) return
  try { stock.value = await previewBundle({ ...form.value, warehouseId:warehouseId.value }) } catch {}
}

async function save() {
  saving.value = true
  try {
    const id = await writeRelation(props.kind,form.value.id ? 'update' : 'create',form.value.id,form.value)
    editVisible.value = false
    ElMessage.success(isBom.value ? 'BOM 草稿已保存' : '组合已保存')
    await refresh()
    await openDetail(Number(id))
  } catch {} finally { saving.value = false }
}

const actions: Record<string, [string, string?]> = {
  enable:['启用组合'], disable:['停用组合','停用后，该组合将停止提供可售参考。'],
  publish:['发布版本','发布后，当前已发布版本将自动停用并保留历史。'],
  retire:['停用版本','停用后，该版本仍可在版本历史中查询。'],
  clone:['复制为新版本'], delete:['删除','请确认删除这条记录。']
}
async function operate(action: string, row: Relation) {
  const [label, confirmText] = actions[action]
  try {
    if (confirmText) await ElMessageBox.confirm(confirmText,label,{type:'warning'})
    const result = await writeRelation(props.kind,action,row.id)
    await refresh()
    ElMessage.success(action === 'clone' ? '新版本草稿已创建' : label+'成功')
    if (action === 'delete') detailVisible.value = false
    else await openDetail(Number(result))
  } catch {}
}
const dateTime = (time?: number) => time ? new Date(time).toLocaleString('zh-CN',{hour12:false}) : '—'
const routeId = () => route.path === compositionPaths[props.kind] ? Number(route.query.id) : 0
onMounted(async () => {
  await refresh()
  if (routeId()) await openDetail(routeId()).catch(()=>{})
})
watch(routeId, id => { if (id) void openDetail(id).catch(()=>{}) })
watch([keyword,state],()=>{page.value=1})
</script>

<template>
  <ContentWrap>
    <el-form inline class="mb-0">
      <el-form-item :label="ownerLabel">
        <el-input v-model="keyword" clearable placeholder="搜索 SKU 编码或名称" style="width:240px"/>
      </el-form-item>
      <el-form-item label="状态">
        <el-select v-model="state" clearable placeholder="全部状态" style="width:140px">
          <el-option v-for="key in availableStates" :key="key" :label="stateLabel[key]" :value="key"/>
        </el-select>
      </el-form-item>
      <el-form-item>
        <el-button @click="keyword='';state=''">重置</el-button>
        <el-button type="primary" @click="openEditor()">{{ isBom ? '新建 BOM' : '新建组合' }}</el-button>
      </el-form-item>
    </el-form>
  </ContentWrap>
  <ContentWrap>
    <el-table v-loading="loading" :data="visibleRows" row-key="id" stripe>
      <el-table-column :label="isBom ? 'BOM 编号' : '销售 SKU 编码'" prop="code" min-width="165"/>
      <el-table-column :label="isBom ? '成品名称' : '组合商品'" prop="sku.name" min-width="170"/>
      <el-table-column v-if="isBom" label="版本" width="85"><template #default="{row}">V{{ row.version }}</template></el-table-column>
      <el-table-column v-else label="类型" width="120"><template #default>虚拟组合</template></el-table-column>
      <el-table-column label="组件数" width="92"><template #default="{row}">{{ row.items.length }}</template></el-table-column>
      <el-table-column label="状态" width="110">
        <template #default="{row}"><el-tag :type="stateTone(row.status)">{{ stateLabel[row.status] }}</el-tag></template>
      </el-table-column>
      <el-table-column label="备注" prop="remark" min-width="150" show-overflow-tooltip/>
      <el-table-column label="操作" width="165" fixed="right">
        <template #default="{row}">
          <el-button link type="primary" @click="openDetail(row.id)">详情</el-button>
          <el-button v-if="!isBom || row.status==='draft'" link type="primary" @click="openEditor(row)">编辑</el-button>
        </template>
      </el-table-column>
    </el-table>
    <Pagination v-model:page="page" v-model:limit="limit" :total="filtered.length"/>
  </ContentWrap>

  <el-drawer v-model="detailVisible" :title="isBom ? '制造 BOM 详情' : '组合商品详情'" size="min(860px, 95vw)">
    <template v-if="detail">
      <el-descriptions :column="2" border class="mb-4">
        <el-descriptions-item :label="isBom ? 'BOM 编号' : '组合类型'">{{ isBom ? detail.code : '虚拟组合' }}</el-descriptions-item>
        <el-descriptions-item :label="ownerLabel">
          <el-button link type="primary" @click="detailVisible=false;router.push({path:'/erp/product/product',query:{skuId:detail.skuId}})">
            {{ detail.sku.code }} · {{ detail.sku.name }}
          </el-button>
        </el-descriptions-item>
        <el-descriptions-item label="状态"><el-tag :type="stateTone(detail.status)">{{ stateLabel[detail.status] }}</el-tag></el-descriptions-item>
        <el-descriptions-item label="备注">{{ detail.remark || '—' }}</el-descriptions-item>
        <template v-if="isBom">
          <el-descriptions-item label="发布时间">{{ dateTime(detail.publishedAt) }}</el-descriptions-item>
          <el-descriptions-item label="停用时间">{{ dateTime(detail.retiredAt) }}</el-descriptions-item>
        </template>
      </el-descriptions>

      <h3 class="mb-2">组成明细</h3>
      <RelationSkuTable :detail="detail.items" :quantity-label="quantityLabel"/>

      <template v-if="isBom">
        <h3 class="mt-5 mb-2">版本记录</h3>
        <el-table :data="history" border>
          <el-table-column label="版本编号" prop="code" min-width="170"/>
          <el-table-column label="状态" width="95"><template #default="{row}">{{ stateLabel[row.status] }}</template></el-table-column>
          <el-table-column label="发布时间" min-width="145"><template #default="{row}">{{ dateTime(row.publishedAt) }}</template></el-table-column>
          <el-table-column label="操作" width="85"><template #default="{row}"><el-button link type="primary" :disabled="detail.id===row.id" @click="openDetail(row.id)">详情</el-button></template></el-table-column>
        </el-table>
        <h3 class="mt-5 mb-2">作为组件被引用</h3>
        <el-table :data="usedIn" border empty-text="没有其他 BOM 引用">
          <el-table-column label="BOM 编号" prop="code" min-width="150"/>
          <el-table-column label="成品" prop="sku.name" min-width="150"/>
          <el-table-column label="状态" width="105"><template #default="{row}">{{ stateLabel[row.status] }}</template></el-table-column>
          <el-table-column label="操作" width="85"><template #default="{row}"><el-button link type="primary" @click="openDetail(row.id)">详情</el-button></template></el-table-column>
        </el-table>
      </template>
      <template v-else>
        <h3 class="mt-5 mb-2">按仓库查看参考可售量</h3>
        <el-select v-model="warehouseId" aria-label="库存仓库" placeholder="选择仓库" style="width:220px" @change="loadStock">
          <el-option v-for="warehouse in warehouses" :key="warehouse.id" :label="warehouse.name" :value="warehouse.id"/>
        </el-select>
        <el-button class="ml-3" @click="loadStock">刷新库存</el-button>
        <el-alert v-if="stock" class="mt-3" :type="stock.reason ? 'warning' : 'info'" :closable="false"
          :title="stock.reason || '参考可售 '+stock.quantity+' 套'"/>
        <el-table v-if="stock" class="mt-3" :data="stock.items" border>
          <el-table-column label="组件" prop="sku.name" min-width="140"/>
          <el-table-column label="组件可用库存" min-width="120"><template #default="{row}">{{ row.available ?? '暂无数据' }}</template></el-table-column>
          <el-table-column label="每套用量" prop="quantity" width="100"/>
          <el-table-column label="此组件支持套数" min-width="125"><template #default="{row}">{{ row.count ?? '—' }}</template></el-table-column>
        </el-table>
        <p class="text-gray-500 mt-3">按所选仓库的组件可用库存计算，套数不计入实物库存。</p>
      </template>
    </template>
    <template #footer>
      <template v-if="detail">
        <template v-if="isBom">
          <el-button v-if="detail.status==='draft'" type="primary" @click="operate('publish',detail)">发布版本</el-button>
          <el-button v-if="detail.status==='draft'" @click="openEditor(detail)">编辑草稿</el-button>
          <el-button v-if="detail.status==='draft'" type="danger" plain @click="operate('delete',detail)">删除草稿</el-button>
          <el-button v-if="detail.status!=='draft'" type="primary" @click="operate('clone',detail)">复制为新版本</el-button>
          <el-button v-if="detail.status==='published'" @click="operate('retire',detail)">停用版本</el-button>
        </template>
        <template v-else>
          <el-button @click="openEditor(detail)">编辑组合</el-button>
          <el-button v-if="detail.status==='enabled'" @click="operate('disable',detail)">停用组合</el-button>
          <el-button v-else type="primary" @click="operate('enable',detail)">启用组合</el-button>
          <el-button v-if="detail.status==='disabled'" type="danger" plain @click="operate('delete',detail)">删除组合</el-button>
        </template>
      </template>
      <el-button @click="detailVisible=false">关闭</el-button>
    </template>
  </el-drawer>

  <el-drawer v-model="editVisible" :title="(form.id ? '编辑' : '新建')+(isBom ? ' BOM 草稿' : '组合商品')" size="min(780px, 95vw)">
    <el-form :model="form" label-width="100px">
      <el-form-item :label="ownerLabel" required>
        <el-select v-model="form.skuId" filterable :disabled="!!form.id" placeholder="从产品资料选择 SKU" style="width:300px" @change="stock=undefined">
          <el-option v-for="sku in catalog" :key="sku.id" :label="skuLabel(sku)" :value="sku.id"
            :disabled="sku.status!==0 || !!sku.masterDataIssue || (virtualIds.includes(sku.id) && sku.id!==form.skuId)"/>
        </el-select>
        <el-button v-if="!form.id" link type="primary" class="ml-3" @click="router.push('/erp/product/product')">前往产品资料</el-button>
      </el-form-item>
      <el-form-item label="备注"><el-input v-model="form.remark" maxlength="200" placeholder="可选"/></el-form-item>
    </el-form>
    <RelationSkuTable v-model="form.items" editing :catalog="catalog" :parent-id="form.skuId" :virtual-ids="virtualIds" :quantity-label="quantityLabel"/>
    <div v-if="!isBom" class="mt-4">
      <el-select v-model="warehouseId" aria-label="预览仓库" placeholder="选择仓库" style="width:210px" @change="stock=undefined">
        <el-option v-for="warehouse in warehouses" :key="warehouse.id" :label="warehouse.name" :value="warehouse.id"/>
      </el-select>
      <el-button class="ml-3" :disabled="!warehouseId || !form.skuId || !form.items.length || form.items.some(x=>!x.skuId || !x.quantity)" @click="preview">计算参考可售</el-button>
      <el-alert v-if="stock" class="mt-3" :type="stock.reason ? 'warning' : 'info'" :closable="false"
        :title="stock.reason || '参考可售 '+stock.quantity+' 套'"/>
    </div>
    <template #footer>
      <el-button @click="editVisible=false">取消</el-button>
      <el-button type="primary" :loading="saving" @click="save">{{ isBom ? '保存草稿' : '保存组合' }}</el-button>
    </template>
  </el-drawer>
</template>
