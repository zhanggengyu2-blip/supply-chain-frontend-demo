<script setup lang="ts">
import { computed, ref } from 'vue'
import { ElMessage } from 'element-plus'
import type { User } from '@/mock/organization'
import { organization, updateOrganization } from '@/services/organization-access'

type UserForm = Pick<User, 'name' | 'username' | 'departmentId' | 'enabled'> & { id?: number }
const search = ref('')
const departmentId = ref<number>()
const form = ref<UserForm>()
const busy = ref(false)
const departments = computed(() => organization.value.departments)
const departmentsById = computed(() => new Map(departments.value.map(department => [department.id, department])))
const selectedDepartment = computed(() => departmentsById.value.get(form.value?.departmentId ?? -1))
const list = computed(() => {
  const keyword = search.value.trim().toLowerCase()
  return organization.value.users.filter(user =>
    (!departmentId.value || user.departmentId === departmentId.value) &&
    (!keyword || [user.name, user.username].some(value => value.toLowerCase().includes(keyword))))
})

function edit(user?: User) {
  if (user) {
    const { id, name, username, departmentId, enabled } = user
    form.value = { id, name, username, departmentId, enabled }
  } else {
    form.value = { name: '', username: '', departmentId: departmentId.value ?? null, enabled: true }
  }
}

async function save() {
  if (!form.value || busy.value) return
  busy.value = true
  try {
    await updateOrganization('user/save', form.value)
    form.value = undefined
    ElMessage.success('用户已保存')
  } catch (error) {
    ElMessage.error((error as Error).message)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <ContentWrap>
    <div class="organization-toolbar">
      <div class="user-filters">
        <el-input v-model="search" aria-label="搜索用户" clearable placeholder="输入姓名或账号" />
        <el-select v-model="departmentId" aria-label="所属部门筛选" clearable placeholder="全部部门">
          <el-option v-for="department in departments" :key="department.id" :value="department.id" :label="department.name" />
        </el-select>
      </div>
      <el-button type="primary" @click="edit()"><Icon icon="ep:plus" /> 新增用户</el-button>
    </div>
  </ContentWrap>
  <ContentWrap>
    <el-table :data="list" row-key="id" empty-text="暂无符合条件的用户">
      <el-table-column prop="name" label="姓名" min-width="130" />
      <el-table-column prop="username" label="账号" min-width="140" />
      <el-table-column label="所属部门" min-width="130">
        <template #default="{ row }">{{ departmentsById.get(row.departmentId)?.name || '—' }}</template>
      </el-table-column>
      <el-table-column label="菜单权限" min-width="140">
        <template #default="{ row }">
          {{ row.kind === 'member' ? '继承所属部门' : row.kind === 'administrator' ? '平台管理' : '开放平台管理' }}
        </template>
      </el-table-column>
      <el-table-column label="状态" width="95">
        <template #default="{ row }"><el-tag :type="row.enabled ? 'success' : 'info'" effect="plain">{{ row.enabled ? '启用' : '停用' }}</el-tag></template>
      </el-table-column>
      <el-table-column label="操作" width="90">
        <template #default="{ row }">
          <el-button v-if="row.kind === 'member'" link type="primary" @click="edit(row)">编辑</el-button>
          <span v-else>—</span>
        </template>
      </el-table-column>
    </el-table>
  </ContentWrap>

  <el-dialog :model-value="Boolean(form)" :title="form?.id ? '编辑用户' : '新增用户'" width="480px"
    destroy-on-close @update:model-value="value => { if (!value) form = undefined }">
    <el-form v-if="form" label-position="top" @submit.prevent="save">
      <el-form-item label="姓名" required><el-input v-model="form.name" maxlength="40" placeholder="输入姓名" /></el-form-item>
      <el-form-item label="账号" required><el-input v-model="form.username" maxlength="32" placeholder="输入账号" /></el-form-item>
      <el-form-item label="所属部门" required>
        <el-select v-model="form.departmentId" filterable placeholder="选择所属部门">
          <el-option v-for="department in departments" :key="department.id" :value="department.id" :label="department.name" />
        </el-select>
        <span v-if="selectedDepartment" class="member-permission">继承{{ selectedDepartment.name }}的 {{ selectedDepartment.menuPaths.length }} 项菜单</span>
      </el-form-item>
      <el-form-item label="状态">
        <el-radio-group v-model="form.enabled"><el-radio :value="true">启用</el-radio><el-radio :value="false">停用</el-radio></el-radio-group>
      </el-form-item>
    </el-form>
    <template #footer>
      <el-button @click="form = undefined">取消</el-button>
      <el-button type="primary" :loading="busy" @click="save">保存</el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.organization-toolbar, .user-filters { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; }
.organization-toolbar { justify-content: space-between; }
.user-filters .el-input { width: 225px; }
.user-filters .el-select { width: 150px; }
.member-permission { color: #657389; font-size: 12px; }
</style>
