<script setup lang="ts">
import { skuLabel, type CatalogSku, type ComponentLine, type Relation } from '@/services/composition'

const props = defineProps<{
  editing?: boolean; catalog?: CatalogSku[]; virtualIds?: number[]; parentId?: number;
  detail?: Relation['items']; quantityLabel: string
}>()
const lines = defineModel<ComponentLine[]>({ default: () => [] })
function itemSku(id?: number) {
  return props.catalog?.find(sku => sku.id === id)
}
function disabled(id: number, own?: number) {
  const sku = itemSku(id)
  return !sku || sku.status !== 0 || !!sku.masterDataIssue || props.virtualIds?.includes(id)
    || id === props.parentId || lines.value.some(line => line.skuId === id && line.skuId !== own)
}
</script>

<template>
  <template v-if="editing">
    <el-table :data="lines" border>
      <el-table-column label="组件 SKU" min-width="240">
        <template #default="{row,$index}">
          <el-select v-model="row.skuId" filterable placeholder="选择组件 SKU" :aria-label="'组件 SKU '+($index+1)">
            <el-option v-for="sku in catalog" :key="sku.id" :label="skuLabel(sku)" :value="sku.id"
              :disabled="disabled(sku.id,row.skuId)" />
          </el-select>
        </template>
      </el-table-column>
      <el-table-column :label="quantityLabel" width="160">
        <template #default="{row,$index}">
          <el-input-number v-model="row.quantity" :min="0.000001" :step="1" :precision="6"
            controls-position="right" style="width:135px" :aria-label="quantityLabel+' '+($index+1)" />
        </template>
      </el-table-column>
      <el-table-column label="基本单位" width="95">
        <template #default="{row}">{{ itemSku(row.skuId)?.unitName || '—' }}</template>
      </el-table-column>
      <el-table-column label="操作" width="85">
        <template #default="{$index}"><el-button link type="danger" @click="lines.splice($index,1)">移除</el-button></template>
      </el-table-column>
    </el-table>
    <el-button class="mt-3" plain @click="lines.push({quantity:1})">添加组件</el-button>
  </template>
  <el-table v-else :data="detail" border>
    <el-table-column label="组件编码" prop="sku.code" min-width="120" />
    <el-table-column label="组件名称" min-width="155">
      <template #default="{row}">
        {{ row.sku.name }}
        <el-tag v-if="!row.sku.enabled" size="small" type="warning">不可用</el-tag>
      </template>
    </el-table-column>
    <el-table-column :label="quantityLabel" prop="quantity" width="120" />
    <el-table-column label="基本单位" prop="sku.unit" width="100" />
  </el-table>
</template>
