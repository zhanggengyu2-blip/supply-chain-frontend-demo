<script setup lang="ts">
import { computed, defineComponent, onErrorCaptured, reactive, ref, watch } from 'vue'
import type { Component, PropType, VNode } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useMediaQuery } from '@vueuse/core'
import { ElMessage, ElMessageBox } from 'element-plus'
import WorkspaceNavigation from './components/WorkspaceNavigation.vue'
import { DEPARTMENTS_PATH, groupFor, HOME_PATH, orderDetailId, pageFor, PLATFORMS_PATH, USERS_PATH } from './config/workspaces'
import { closePage, closeWorkspaceTabs, LEGACY_TAB_STORAGE_KEY, pruneTabs, restoreTabs, TAB_STORAGE_KEY, visitPage } from './services/workspace-tabs'
import { canAccess, organization, updateOrganization } from './services/organization-access'
import { resetDatabase, snapshot } from './mock/engine'

const route = useRoute()
const router = useRouter()
const help = ref(false)
const collapsePreference = ref(false)
const smallViewport = useMediaQuery('(max-width: 720px)')
const collapsed = computed(() => smallViewport.value || collapsePreference.value)
const failed = ref(false)
const switching = ref(false)
const switchOpen = ref(false)
const tabStrip = ref<HTMLElement>()
const aiAnalysisUrl = import.meta.env.VITE_AI_ANALYSIS_URL?.trim() || 'http://127.0.0.1:3000/'
const activeUser = computed(() => organization.value.user)
const selectableUsers = computed(() => organization.value.users.filter(user => user.enabled))
const group = computed(() => groupFor(route.path))
const departmentNames = computed(() => new Map(organization.value.departments.map(item => [item.id, item.name])))

let cached: string | null = null
try {
  cached = sessionStorage.getItem(TAB_STORAGE_KEY) ?? sessionStorage.getItem(LEGACY_TAB_STORAGE_KEY)
} catch {}
const tabState = reactive(restoreTabs(cached, canAccess))

function pageTitle(path: string) {
  const orderId = orderDetailId(path)
  if (orderId) {
    const order = snapshot().tables['oms/order'].find(item => item.id === Number(orderId))
    if (order?.no) return '订单 · ' + order.no
  }
  return pageFor(path)?.title ?? String(route.meta.title ?? '供应链总览')
}

const title = computed(() => String(route.meta.title || '供应链总览'))
const tabs = computed(() => tabState.tabs.filter(tab => canAccess(tab.path)).map(tab => ({
  ...tab, title: pageTitle(tab.path)
})))
const hasClosableTabs = computed(() => tabs.value.some(tab => tab.path !== HOME_PATH))
const hasOtherClosableTabs = computed(() => tabs.value.some(tab => tab.path !== HOME_PATH && tab.path !== route.path))

// 每个页面拥有独立缓存。关闭页签时移出缓存，切换账号时销毁上一账号的页面实例。
const pageViews = new Map<string, Component>()
const cacheName = (path: string) => 'BusinessPage:' + path
const cacheNames = computed(() => tabs.value.map(tab => cacheName(tab.path)))
function viewFor(path: string) {
  let view = pageViews.get(path)
  if (!view) {
    view = defineComponent({
      name: cacheName(path),
      props: { view: { type: Object as PropType<VNode>, required: true } },
      setup(props) { return () => props.view }
    })
    pageViews.set(path, view)
  }
  return view
}

watch(() => route.fullPath, location => {
  failed.value = false
  visitPage(tabState, location, canAccess)
}, { immediate: true })

watch(tabState, state => {
  const open = new Set(state.tabs.map(tab => tab.path))
  for (const path of pageViews.keys()) if (!open.has(path)) pageViews.delete(path)
  try { sessionStorage.setItem(TAB_STORAGE_KEY, JSON.stringify(state)) } catch {}
}, { deep: true })

watch([() => route.path, tabStrip], () => {
  const strip = tabStrip.value
  const active = strip?.querySelector('.page-tab.active')
  if (!strip || !active) return
  const viewport = strip.getBoundingClientRect()
  const tab = active.getBoundingClientRect()
  const homeWidth = active.classList.contains('is-home') ? 0 : strip.querySelector('.is-home')?.getBoundingClientRect().width ?? 0
  const left = viewport.left + homeWidth
  if (tab.right > viewport.right) strip.scrollLeft += tab.right - viewport.right
  else if (tab.left < left) strip.scrollLeft += tab.left - left
}, { flush: 'post' })

onErrorCaptured(error => {
  console.error(error)
  failed.value = true
  return false
})

function openAiAnalysis() {
  window.open(aiAnalysisUrl, '_blank', 'popup,noopener,noreferrer,width=1280,height=900')
}

function handleAccount(command: string) {
  if (command === 'sidebar') {
    collapsePreference.value = !collapsePreference.value
  } else if (command === 'switch') {
    switchOpen.value = true
  } else {
    router.push(command)
  }
}

async function switchUser(id: number) {
  if (switching.value) return
  if (id === activeUser.value?.id) {
    switchOpen.value = false
    return
  }
  switching.value = true
  try {
    await updateOrganization('session/select', { id })
    failed.value = false
    pruneTabs(tabState, canAccess)
    if (!canAccess(route.path)) await router.replace(HOME_PATH)
    switchOpen.value = false
  } catch (error) {
    ElMessage.error((error as Error).message)
  } finally {
    switching.value = false
  }
}

function closeTab(path: string) {
  const next = closePage(tabState, path)
  if (next) router.push(next)
}

function manageTabs(command: 'others' | 'all') {
  const next = closeWorkspaceTabs(tabState, command === 'others' ? route.path : HOME_PATH)
  if (next !== route.fullPath) router.push(next)
}

async function reset() {
  try {
    await ElMessageBox.confirm('将恢复初始数据，当前更改将被清除。确认继续？', '数据重置', {
      confirmButtonText: '确认恢复', cancelButtonText: '取消', type: 'warning'
    })
  } catch { return }
  resetDatabase()
  window.location.reload()
}
</script>

<template>
  <el-config-provider size="default">
    <div class="app-frame" :class="{ 'is-collapsed': collapsed }">
      <WorkspaceNavigation :collapsed="collapsed" />

      <section class="work-area">
        <header class="topbar">
          <nav ref="tabStrip" class="page-tabs" aria-label="页面页签">
            <div v-for="tab in tabs" :key="tab.path" class="page-tab"
              :class="{ active: route.path === tab.path, 'is-home': tab.path === HOME_PATH }">
              <button type="button" class="page-tab-link" :aria-current="route.path === tab.path ? 'page' : undefined"
                @click="router.push(tab.location)">{{ tab.title }}</button>
              <button v-if="tab.path !== HOME_PATH" type="button" class="page-tab-close"
                :aria-label="`关闭${tab.title}`" @click="closeTab(tab.path)">
                <Icon icon="ep:close" :size="12" />
              </button>
            </div>
          </nav>
          <div class="topbar-actions">
            <el-dropdown trigger="click" placement="bottom-end" @command="manageTabs">
              <button type="button" class="tab-manager-trigger" aria-label="页签管理" title="页签管理">
                <Icon icon="ep:more" />
              </button>
              <template #dropdown>
                <el-dropdown-menu class="tab-manager-menu" aria-label="页签管理">
                  <el-dropdown-item command="others" :disabled="!hasOtherClosableTabs">关闭其他页签</el-dropdown-item>
                  <el-dropdown-item command="all" :disabled="!hasClosableTabs">关闭全部页签</el-dropdown-item>
                </el-dropdown-menu>
              </template>
            </el-dropdown>
            <el-button text aria-label="AI智能体分析" title="在新窗口打开" @click="openAiAnalysis">
              <Icon icon="ep:magic-stick" /><span class="ai-label">AI智能体分析</span>
            </el-button>
            <el-button text aria-label="使用帮助" @click="help = true">
              <Icon icon="ep:question-filled" /><span class="help-label">使用帮助</span>
            </el-button>
            <el-dropdown class="profile" trigger="click" placement="bottom-end" @command="handleAccount">
              <button type="button" class="profile-trigger" aria-label="账号与设置" :title="activeUser?.name">
                {{ activeUser?.name.slice(0, 1) || '账' }}
              </button>
              <template #dropdown>
                <el-dropdown-menu class="account-menu" aria-label="账号与设置">
                  <li class="account-summary" role="presentation">
                    <strong>{{ activeUser?.name }}</strong>
                    <span v-if="organization.department">{{ organization.department.name }}</span>
                  </li>
                  <el-dropdown-item :command="HOME_PATH">供应链总览</el-dropdown-item>
                  <el-dropdown-item v-if="canAccess(DEPARTMENTS_PATH)" :command="DEPARTMENTS_PATH">部门管理</el-dropdown-item>
                  <el-dropdown-item v-if="canAccess(USERS_PATH)" :command="USERS_PATH">用户管理</el-dropdown-item>
                  <el-dropdown-item v-if="canAccess(PLATFORMS_PATH)" :command="PLATFORMS_PATH">开放平台配置</el-dropdown-item>
                  <el-dropdown-item v-if="!smallViewport" command="sidebar">{{ collapsed ? '展开导航' : '折叠导航' }}</el-dropdown-item>
                  <el-dropdown-item command="switch" divided>切换用户</el-dropdown-item>
                </el-dropdown-menu>
              </template>
            </el-dropdown>
          </div>
        </header>

        <main>
          <el-breadcrumb class="workspace-breadcrumb" separator="/">
            <el-breadcrumb-item v-if="route.path !== HOME_PATH" :to="HOME_PATH">供应链总览</el-breadcrumb-item>
            <el-breadcrumb-item v-if="group && group.title !== title">{{ group.title }}</el-breadcrumb-item>
            <el-breadcrumb-item v-else-if="!group && route.path.startsWith('/settings/')">系统设置</el-breadcrumb-item>
            <el-breadcrumb-item>{{ title }}</el-breadcrumb-item>
          </el-breadcrumb>
          <h1 class="sr-only">{{ title }}</h1>
          <el-result v-if="failed" icon="error" title="页面暂时无法显示" sub-title="请刷新页面后重试。" />
          <RouterView v-else v-slot="{ Component: page, route: current }">
            <KeepAlive :key="activeUser?.id" :include="cacheNames">
              <component :is="viewFor(current.path)" v-if="page && canAccess(current.path)" :key="current.path" :view="page" />
            </KeepAlive>
          </RouterView>
          <footer class="workspace-footer">供应链业务协同平台</footer>
        </main>
      </section>

      <el-dialog v-model="switchOpen" title="切换用户" width="460px">
        <div class="account-picker">
          <button v-for="user in selectableUsers" :key="user.id" type="button" :disabled="switching"
            :aria-current="user.id === activeUser?.id ? 'true' : undefined" @click="switchUser(user.id)">
            <span class="account-avatar">{{ user.name.slice(0, 1) }}</span>
            <span class="account-name">
              <strong>{{ user.name }}</strong>
              <small>{{ [departmentNames.get(user.departmentId ?? -1), user.username].filter(Boolean).join(' · ') }}</small>
            </span>
            <span v-if="user.id === activeUser?.id" class="account-selected">当前用户</span>
          </button>
        </div>
      </el-dialog>

      <el-dialog v-model="help" title="使用帮助" width="580px">
        <ul class="help-list">
          <li>悬停或点击左侧业务菜单，选择子项打开页面。</li>
          <li>在顶部切换或关闭已经打开的页面。</li>
          <li>右上角可以切换用户，成员的可用菜单由所属部门决定。</li>
        </ul>
        <template #footer>
          <el-button v-if="activeUser?.kind === 'administrator'" @click="reset">恢复初始数据</el-button>
          <el-button type="primary" @click="help = false">关闭</el-button>
        </template>
      </el-dialog>
    </div>
  </el-config-provider>
</template>

<style scoped>
.account-summary { display: grid; gap: 4px; padding: 9px 16px; border-bottom: 1px solid #e4e8ef; color: #34445b; }
.account-summary span, .account-name small { color: #68768a; font-size: 12px; }
.account-picker { display: grid; gap: 6px; }
.account-picker button {
  display: flex; align-items: center; gap: 12px; width: 100%; padding: 10px 12px; text-align: left;
  border: 1px solid #e3e9f1; border-radius: 6px; color: #34445b; background: #fff; cursor: pointer;
}
.account-picker button:hover, .account-picker button[aria-current] { border-color: #a9c2de; background: #f2f7fd; }
.account-avatar { display: grid; place-items: center; width: 34px; height: 34px; border-radius: 50%; color: #456e9a; background: #e9eff7; }
.account-name { display: grid; gap: 4px; }
.account-selected { margin-left: auto; color: #376da9; font-size: 12px; }
.page-tab.is-home { position: sticky; left: 0; z-index: 1; background: #fff; }
.page-tab.is-home.active { background: #edf3fa; }
@media (max-width: 720px) { .ai-label { display: none; } }
</style>
