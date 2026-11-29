<script setup lang="ts">
import { ref } from 'vue'
import { ItemApi, type ItemVO } from '@/api/wms/md/item'
import ItemBrandSelect from './brand/components/ItemBrandSelect.vue'

const visible = ref(false)
const loading = ref(false)
const product = ref<ItemVO>()
const attributes = ref<Record<string, string | number | undefined>>({})
const emit = defineEmits(['success'])
const message = useMessage()
const measurements = [
  { key: 'length', label: '长度 (cm)' }, { key: 'width', label: '宽度 (cm)' },
  { key: 'height', label: '高度 (cm)' }, { key: 'grossWeight', label: '毛重 (kg)' },
  { key: 'netWeight', label: '净重 (kg)' }
]

async function open(id: number) {
  const row: ItemVO = await ItemApi.getItem(id)
  const sku = row.skus?.[0]
  product.value = row
  attributes.value = { brandId: row.brandId, remark: row.remark,
    warehouseBarcode: sku?.warehouseBarcode, packaging: sku?.packaging,
    ...Object.fromEntries(measurements.map(({ key }) => [key, sku?.[key as keyof typeof sku]])) } as typeof attributes.value
  visible.value = true
}

async function save() {
  if (!product.value?.id) return
  loading.value = true
  try {
    await ItemApi.updateItem({ id: product.value.id, ...attributes.value })
    visible.value = false
    emit('success')
    message.success('仓储属性已保存')
  } catch {} finally { loading.value = false }
}
defineExpose({ open })
</script>

<template>
  <Dialog v-model="visible" title="编辑仓储属性" width="660px">
    <template v-if="product">
      <el-descriptions :column="2" border>
        <el-descriptions-item label="内部 SKU ID">{{ product.id }}</el-descriptions-item>
        <el-descriptions-item label="企业 SKU 编码">{{ product.skus?.[0]?.code }}</el-descriptions-item>
        <el-descriptions-item label="商品名称">{{ product.name }}</el-descriptions-item>
        <el-descriptions-item label="规格和单位">{{ product.skus?.[0]?.name }} / {{ product.unit }}</el-descriptions-item>
      </el-descriptions>
      <el-form class="mt-4" :model="attributes" label-width="105px">
        <el-form-item label="仓储品牌"><ItemBrandSelect v-model="attributes.brandId" /></el-form-item>
        <el-form-item label="仓储条码"><el-input v-model="attributes.warehouseBarcode" placeholder="留空时显示 ERP 条码" /></el-form-item>
        <el-form-item label="包装规格"><el-input v-model="attributes.packaging" placeholder="如 12 件/箱" /></el-form-item>
        <el-row :gutter="10">
          <el-col v-for="field in measurements" :key="field.key" :span="12">
            <el-form-item :label="field.label"><el-input-number v-model="attributes[field.key]" :min="0" :precision="2" /></el-form-item>
          </el-col>
        </el-row>
        <el-form-item label="作业备注"><el-input v-model="attributes.remark" type="textarea" /></el-form-item>
      </el-form>
    </template>
    <template #footer>
      <el-button @click="visible=false">取消</el-button>
      <el-button type="primary" :loading="loading" @click="save">保存仓储属性</el-button>
    </template>
  </Dialog>
</template>
