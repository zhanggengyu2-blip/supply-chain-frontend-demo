<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { groupFor, HOME_PATH, menuGroups, menuPathFor, pageFor } from '../config/workspaces'
import { canAccess } from '../services/organization-access'

defineProps<{ collapsed: boolean }>()
const route = useRoute()
const nav = ref<HTMLElement>()
const flyout = ref<HTMLElement>()
const openId = ref<string>()
const pinned = ref(false)
const placement = ref({ left: 0, top: 0 })
let anchor: HTMLElement | undefined
let timer: ReturnType<typeof setTimeout> | undefined

const visibleGroups = computed(() => menuGroups.map(group => ({
  ...group,
  sections: group.sections.map(section => ({
    ...section,
    pages: section.paths.filter(canAccess).map(path => pageFor(path)!)
  })).filter(section => section.pages.length)
})).filter(group => group.sections.length))
const visiblePopup = computed(() => visibleGroups.value.find(group => group.id === openId.value))
const activeGroup = computed(() => groupFor(route.path)?.id)
const activePath = computed(() => menuPathFor(route.path))

function clearTimer() {
  clearTimeout(timer)
}

function place() {
  if (!nav.value || !anchor || !flyout.value) return
  const navEdge = nav.value.getBoundingClientRect().right
  const origin = anchor.getBoundingClientRect().top
  placement.value = { left: navEdge, top: Math.max(8, Math.min(origin, window.innerHeight - flyout.value.offsetHeight - 8)) }
}

function close() {
  clearTimer()
  pinned.value = false
  openId.value = undefined
}

function show(id: string, trigger: HTMLElement, pin: boolean, focus = false) {
  clearTimer()
  anchor = trigger
  pinned.value = pin
  openId.value = id
  placement.value = { left: nav.value?.getBoundingClientRect().right ?? 0, top: trigger.getBoundingClientRect().top }
  nextTick(() => {
    place()
    if (focus) flyout.value?.querySelector<HTMLElement>('a')?.focus()
  })
}

function preview(id: string, event: MouseEvent) {
  clearTimer()
  if (pinned.value || openId.value === id) return
  const trigger = event.currentTarget as HTMLElement
  timer = setTimeout(() => show(id, trigger, false), 180)
}

function scheduleClose() {
  clearTimer()
  if (!pinned.value) timer = setTimeout(close, 260)
}

function toggle(id: string, event: MouseEvent) {
  if (openId.value === id && pinned.value) return close()
  show(id, event.currentTarget as HTMLElement, true, event.detail === 0)
}

function outside(event: PointerEvent) {
  const target = event.target as Node
  if (openId.value && !nav.value?.contains(target) && !flyout.value?.contains(target)) close()
}

function escape(event: KeyboardEvent) {
  if (event.key !== 'Escape' || !openId.value) return
  if (flyout.value?.contains(document.activeElement)) anchor?.focus()
  close()
}

watch(() => route.fullPath, close)
watch(visiblePopup, popup => { if (!popup) close() })
onMounted(() => {
  document.addEventListener('pointerdown', outside)
  document.addEventListener('keydown', escape)
  window.addEventListener('resize', place)
})
onBeforeUnmount(() => {
  clearTimer()
  document.removeEventListener('pointerdown', outside)
  document.removeEventListener('keydown', escape)
  window.removeEventListener('resize', place)
})
</script>

<template>
  <aside ref="nav" class="sidebar" aria-label="业务导航">
    <RouterLink :to="HOME_PATH" class="workspace-brand" aria-label="供应链业务协同平台 · 供应链总览" @click="close">
      <span class="brand-mark"><Icon icon="ep:operation" :size="18" /></span>
      <span v-if="!collapsed">供应链业务协同平台</span>
    </RouterLink>
    <nav class="domain-menu" aria-label="业务菜单" @scroll.passive="place">
      <button
        v-for="group in visibleGroups"
        :key="group.id"
        type="button"
        class="domain-menu-button"
        :class="{ 'is-current': group.id === activeGroup, 'is-open': group.id === openId }"
        :aria-label="group.title"
        :aria-expanded="group.id === openId"
        :aria-controls="group.id === openId ? 'navigation-flyout' : undefined"
        @mouseenter="preview(group.id, $event)"
        @mouseleave="scheduleClose"
        @click="toggle(group.id, $event)"
      >
        <Icon :icon="group.icon" :size="18" />
        <span v-if="!collapsed">{{ group.title }}</span>
        <Icon v-if="!collapsed" icon="ep:arrow-right" :size="12" class="domain-caret" />
      </button>
    </nav>
  </aside>

  <Teleport to="body">
    <section
      v-if="visiblePopup"
      id="navigation-flyout"
      ref="flyout"
      class="navigation-flyout"
      :class="{ 'has-sections': visiblePopup.sections.length > 1 }"
      :aria-label="visiblePopup.title + '子菜单'"
      :style="{ left: placement.left + 'px', top: placement.top + 'px' }"
      @mouseenter="clearTimer"
      @mouseleave="scheduleClose"
    >
      <h2>{{ visiblePopup.title }}</h2>
      <div class="flyout-sections">
        <section v-for="section in visiblePopup.sections" :key="section.title || visiblePopup.id">
          <h3 v-if="section.title">{{ section.title }}</h3>
          <RouterLink
            v-for="page in section.pages"
            :key="page.path"
            :to="page.path"
            :class="{ 'is-current': page.path === activePath }"
            :aria-current="page.path === activePath ? 'page' : undefined"
            @click="close"
          >{{ page.title }}</RouterLink>
        </section>
      </div>
    </section>
  </Teleport>
</template>

<style scoped>
.workspace-brand {
  display: flex; gap: 10px; align-items: center; height: 72px; padding: 0 16px; flex-shrink: 0;
  background: #192536; color: #eef3fa; font-size: 14px; font-weight: 650; white-space: nowrap; text-decoration: none;
}
.brand-mark {
  display: grid; place-items: center; width: 32px; height: 32px; flex-shrink: 0;
  border-radius: 7px; color: #d9e7f7; background: #344c69;
}
.domain-menu { display: grid; align-content: start; gap: 4px; padding: 12px 10px; overflow-y: auto; }
.domain-menu-button {
  display: flex; align-items: center; gap: 12px; width: 100%; min-height: 45px; padding: 0 12px;
  border: 0; border-radius: 6px; background: transparent; color: #c4d0df; cursor: pointer; text-align: left;
  white-space: nowrap; font-size: 14px; font-weight: 550;
}
.domain-menu-button:hover, .domain-menu-button.is-open { background: #31445d; color: #fff; }
.domain-menu-button.is-current { background: var(--sidebar-current); color: #fff; }
.domain-caret { margin-left: auto; opacity: .75; }
.is-collapsed .workspace-brand, .is-collapsed .domain-menu-button { justify-content: center; }
.is-collapsed .workspace-brand { padding: 0; }
.is-collapsed .domain-menu-button { padding: 0; }
.navigation-flyout {
  position: fixed; z-index: 80; box-sizing: border-box; min-width: 188px;
  max-width: min(460px, calc(100vw - 76px)); max-height: calc(100dvh - 16px);
  padding: 14px 14px 12px; border: 1px solid #dae2ec; border-radius: 0 8px 8px 0;
  box-shadow: 4px 10px 28px #19253625; background: #fff; color: #273346; overflow-y: auto;
}
.navigation-flyout.has-sections { width: 350px; }
.navigation-flyout h2 { margin: 1px 8px 10px; font-size: 15px; }
.flyout-sections { display: flex; flex-wrap: wrap; gap: 6px 14px; }
.flyout-sections > section { flex: 1 1 136px; }
.flyout-sections h3 { margin: 4px 8px 4px; color: #647185; font-size: 12px; font-weight: 550; }
.flyout-sections a {
  display: block; padding: 9px 8px; border-radius: 5px; color: #34445b;
  text-decoration: none; font-size: 13px; white-space: nowrap;
}
.flyout-sections a:hover, .flyout-sections a.is-current { background: #edf3fa; color: #285b93; }
.domain-menu-button:focus-visible, .flyout-sections a:focus-visible, .workspace-brand:focus-visible {
  outline: 2px solid #78a6d2; outline-offset: -2px;
}
@media (max-width: 900px) { .workspace-brand { height: 60px; } }
</style>
