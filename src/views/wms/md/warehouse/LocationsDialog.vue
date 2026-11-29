<script setup lang="ts">
import { ref } from 'vue'
import request from '@/config/axios'
import type { WarehouseVO } from '@/api/wms/md/warehouse'

type Location = { id?: number; code: string; name: string }
const visible = ref(false)
const saving = ref(false)
const warehouse = ref<WarehouseVO>()
const locations = ref<Location[]>([])
const form = ref<Location>()
const message = useMessage()
const refresh = async () => {
  locations.value = await request.get({ url: '/wms/location/list', params: { warehouseId: warehouse.value?.id } })
}

async function open(row: WarehouseVO) {
  warehouse.value = row
  form.value = undefined
  await refresh()
  visible.value = true
}

async function save() {
  if (!form.value) return
  saving.value = true
  try {
    const action = form.value.id ? 'update' : 'create'
    await request.post({ url: '/wms/location/' + action, params: { id: form.value.id },
      data: { ...form.value, warehouseId: warehouse.value?.id } })
    form.value = undefined
    await refresh()
    message.success('货位已保存')
  } catch {} finally { saving.value = false }
}

async function remove(row: Location) {
  try {
    await message.delConfirm()
    await request.delete({ url: '/wms/location/delete', params: { id: row.id, warehouseId: warehouse.value?.id } })
    await refresh()
    message.success('货位已删除')
  } catch {}
}
defineExpose({ open })
</script>

<template>
  <Dialog v-model="visible" :title="'货位管理 · ' + (warehouse?.name || '')" width="700px">
    <el-button type="primary" plain class="mb-3" @click="form={code:'',name:''}">新增货位</el-button>
    <el-table :data="locations" row-key="id" max-height="320">
      <el-table-column label="货位 ID" prop="id" width="100" />
      <el-table-column label="货位编号" prop="code" />
      <el-table-column label="货位名称" prop="name" />
      <el-table-column label="操作" width="145">
        <template #default="{row}">
          <el-button link type="primary" @click="form={...row}">编辑</el-button>
          <el-button link type="danger" @click="remove(row)">删除</el-button>
        </template>
      </el-table-column>
    </el-table>
    <el-form v-if="form" :model="form" class="mt-4" label-width="100px">
      <el-form-item label="货位编号"><el-input v-model="form.code" :disabled="!!form.id" maxlength="24" /></el-form-item>
      <el-form-item label="货位名称"><el-input v-model="form.name" maxlength="60" /></el-form-item>
      <el-form-item><el-button type="primary" :loading="saving" @click="save">保存货位</el-button><el-button @click="form=undefined">取消编辑</el-button></el-form-item>
    </el-form>
  </Dialog>
</template>
