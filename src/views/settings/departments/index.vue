<script setup lang="ts">
import { computed, ref } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { grantablePaths, menuGroups, pageFor } from '@/config/workspaces'
import type { Department } from '@/mock/organization'
import { organization, updateOrganization } from '@/services/organization-access'

type DepartmentForm = Omit<Department, 'id'> & { id?: number }
const search = ref('')
const form = ref<DepartmentForm>()
const busy = ref(false)
const grantable = new Set(grantablePaths)
const permissionTree = menuGroups.map(group => ({
  id: group.id,
  label: group.title,
  children: group.sections.flatMap(section => section.paths.filter(path => grantable.has(path)).map(path => ({
    id: path,
    label: pageFor(path)!.title
  })))
}))
const list = computed(() => organization.value.departments.filter(item => item.name.includes(search.value.trim())))
const memberCounts = computed(() => {
  const counts = new Map<number, number>()
  for (const user of organization.value.users) {
    if (user.departmentId != null) counts.set(user.departmentId, (counts.get(user.departmentId) ?? 0) + 1)
  }
  return counts
})

function systems(paths: string[]) {
  const pages = paths.flatMap(path => pageFor(path) ?? [])
  const directSystems = [...new Set(pages.filter(page => !page.sharedWith?.length).map(page => page.module))]
  return directSystems.length ? directSystems : pages.length ? ['共用菜单'] : []
}

function edit(item?: Department) {
  form.value = item ? { ...item, menuPaths: [...item.menuPaths] } : { name: '', remark: '', menuPaths: [] }
}

function selectMenus(_node: unknown, state: { checkedKeys: string[] }) {
  if (form.value) form.value.menuPaths = state.checkedKeys.filter(path => grantable.has(path))
}

async function save() {
  if (!form.value || busy.value) return
  busy.value = true
  try {
    await updateOrganization('department/save', form.value)
    form.value = undefined
    ElMessage.success('部门已保存')
  } catch (error) {
    ElMessage.error((error as Error).message)
  } finally {
    busy.value = false
  }
}

async function remove(item: Department) {
  try {
    await ElMessageBox.confirm(`确定删除「${item.name}」吗？`, '删除部门', {
      type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消'
    })
  } catch { return }
  try {
    await updateOrganization('department/delete', { id: item.id })
    ElMessage.success('部门已删除')
  } catch (error) {
    ElMessage.error((error as Error).message)
  }
}
</script>

<template>
  <ContentWrap>
    <div class="organization-toolbar">
      <el-input v-model="search" aria-label="搜索部门" placeholder="搜索部门名称" clearable />
      <el-button type="primary" @click="edit()"><Icon icon="ep:plus" /> 新增部门</el-button>
    </div>
  </ContentWrap>
  <ContentWrap>
    <el-table :data="list" row-key="id" empty-text="暂无符合条件的部门">
      <el-table-column prop="name" label="部门名称" min-width="140" />
      <el-table-column label="关联业务系统" min-width="170">
        <template #default="{ row }">
          <div v-if="systems(row.menuPaths).length" class="organization-tags">
            <el-tag v-for="system in systems(row.menuPaths)" :key="system" effect="plain">{{ system }}</el-tag>
          </div>
          <span v-else>—</span>
        </template>
      </el-table-column>
      <el-table-column label="可用菜单" width="100" align="right">
        <template #default="{ row }">{{ row.menuPaths.length }} 项</template>
      </el-table-column>
      <el-table-column label="成员" width="90" align="right">
        <template #default="{ row }">{{ memberCounts.get(row.id) ?? 0 }} 人</template>
      </el-table-column>
      <el-table-column prop="remark" label="备注" min-width="170" show-overflow-tooltip />
      <el-table-column label="操作" width="140">
        <template #default="{ row }">
          <el-button link type="primary" @click="edit(row)">编辑</el-button>
          <el-tooltip :disabled="!memberCounts.get(row.id)" content="请先调整该部门成员的所属部门">
            <span><el-button link type="danger" :disabled="Boolean(memberCounts.get(row.id))" @click="remove(row)">删除</el-button></span>
          </el-tooltip>
        </template>
      </el-table-column>
    </el-table>
  </ContentWrap>

  <el-dialog :model-value="Boolean(form)" :title="form?.id ? '编辑部门' : '新增部门'" width="560px"
    destroy-on-close @update:model-value="value => { if (!value) form = undefined }">
    <el-form v-if="form" label-position="top" @submit.prevent="save">
      <el-form-item label="部门名称" required>
        <el-input v-model="form.name" maxlength="40" placeholder="输入部门名称" />
      </el-form-item>
      <el-form-item label="备注">
        <el-input v-model="form.remark" maxlength="120" placeholder="输入部门职责或备注" />
      </el-form-item>
      <div class="permissions-heading"><strong>菜单权限</strong><span>已选 {{ form.menuPaths.length }} 项</span></div>
      <p class="permissions-hint">部门成员继承所选菜单。供应链总览默认可访问。</p>
      <el-tree
        class="permission-tree"
        :data="permissionTree"
        :default-checked-keys="form.menuPaths"
        :default-expand-all="false"
        :expand-on-click-node="true"
        node-key="id"
        show-checkbox
        @check="selectMenus"
      />
    </el-form>
    <template #footer>
      <el-button @click="form = undefined">取消</el-button>
      <el-button type="primary" :loading="busy" @click="save">保存</el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.organization-toolbar { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 10px; }
.organization-toolbar .el-input { width: min(300px, 100%); }
.organization-tags { display: flex; flex-wrap: wrap; gap: 6px; }
.permissions-heading { display: flex; justify-content: space-between; color: #273346; font-size: 14px; }
.permissions-heading span, .permissions-hint { font-size: 12px; color: #657389; }
.permissions-hint { margin: 6px 0 10px; }
.permission-tree { max-height: min(360px, 43dvh); overflow: auto; padding: 6px; border: 1px solid #e3e9f1; border-radius: 6px; }
.permission-tree :deep(.el-tree-node__content) { min-height: 34px; border-radius: 4px; }
</style>
