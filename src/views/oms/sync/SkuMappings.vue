<script setup lang="ts">
import { computed, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { channelAction, PLATFORMS, readChannels } from '@/services/channels'

const props = defineProps<{ data: ReturnType<typeof readChannels> }>()
const emit = defineEmits(['change'])
const visible = ref(false)
const loading = ref(false)
const shopId = ref<number>()
type MappingForm = { id?: number; shopId?: number; externalSkuId: string; externalProductId: string; skuId?: number; enabled: boolean }
const form = ref<MappingForm>()
const mappings = computed(() => props.data.skuMappings.filter(row => row.shopId === shopId.value))
const productFor = (id: number) => props.data.products.find(product => product.id === id)

function open(id?: number) {
  shopId.value = id ?? props.data.shops[0]?.id
  form.value = undefined
  visible.value = true
}
function add() {
  form.value = { shopId: shopId.value, externalSkuId: '', externalProductId: '', enabled: true }
}
async function save() {
  if (!form.value) return
  loading.value = true
  try {
    await channelAction('sku-mapping-save', form.value.id, form.value)
    form.value = undefined
    emit('change')
    ElMessage.success('SKU 映射已保存，可重试失败的同步记录')
  } catch {} finally { loading.value = false }
}
defineExpose({ open })
</script>

<template>
  <el-drawer v-model="visible" title="平台 SKU 映射" size="min(820px, 90vw)">
    <el-form inline>
      <el-form-item label="平台店铺">
        <el-select v-model="shopId" style="width:260px" @change="form=undefined">
          <el-option v-for="shop in data.shops" :key="shop.id" :value="shop.id" :label="PLATFORMS[shop.platform]+' / '+shop.name" />
        </el-select>
      </el-form-item>
      <el-form-item><el-button type="primary" plain :disabled="!shopId" @click="add">新增映射</el-button></el-form-item>
    </el-form>
    <el-table :data="mappings" row-key="id" max-height="360">
      <el-table-column label="平台商品 ID" prop="externalProductId" min-width="115" />
      <el-table-column label="平台 SKU ID" prop="externalSkuId" min-width="145" />
      <el-table-column label="企业商品 / SKU" min-width="175">
        <template #default="{row}">
          {{ productFor(row.skuId)?.productName || '内部 SKU 待核对' }}
          <div class="text-gray-500">{{ productFor(row.skuId)?.code || row.skuId }}</div>
        </template>
      </el-table-column>
      <el-table-column label="销售状态" width="105">
        <template #default="{row}">
          <el-tag :type="row.enabled && productFor(row.skuId)?.status === 0 && !productFor(row.skuId)?.masterDataIssue ? 'success' : 'info'">
            {{ !row.enabled ? '已停用' : productFor(row.skuId)?.status === 0 && !productFor(row.skuId)?.masterDataIssue ? '可接单' : '商品不可用' }}
          </el-tag>
        </template>
      </el-table-column>
      <el-table-column label="操作" width="80">
        <template #default="{row}"><el-button link type="primary" @click="form={...row}">编辑</el-button></template>
      </el-table-column>
    </el-table>
    <el-form v-if="form" class="mt-4" :model="form" label-width="110px">
      <el-form-item label="平台商品 ID"><el-input v-model="form.externalProductId" maxlength="100" /></el-form-item>
      <el-form-item label="平台 SKU ID"><el-input v-model="form.externalSkuId" :disabled="!!form.id" maxlength="100" /></el-form-item>
      <el-form-item label="关联企业 SKU">
        <el-select v-model="form.skuId" filterable placeholder="按名称或企业 SKU 编码搜索">
          <el-option v-for="product in data.products" :key="product.id" :value="product.id" :disabled="product.status !== 0 || !!product.masterDataIssue" :label="(product.code || product.id)+' / '+product.productName" />
        </el-select>
      </el-form-item>
      <el-form-item label="启用映射"><el-switch v-model="form.enabled" /></el-form-item>
      <el-form-item><el-button type="primary" :loading="loading" @click="save">保存映射</el-button><el-button @click="form=undefined">取消编辑</el-button></el-form-item>
    </el-form>
  </el-drawer>
</template>
