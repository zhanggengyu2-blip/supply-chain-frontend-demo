import { canonicalPath, HOME_PATH, pageFor } from '../config/workspaces.ts'

export type WorkspaceTab = { path: string; location: string }
export type WorkspaceTabs = { tabs: WorkspaceTab[]; active: string }
export const TAB_STORAGE_KEY = 'supply-chain:workspace-tabs:v2'
export const LEGACY_TAB_STORAGE_KEY = 'supply-chain:workspace-tabs:v1'
type CanOpen = (path: string) => boolean

export function initialTabs(): WorkspaceTabs {
  return { tabs: [{ path: HOME_PATH, location: HOME_PATH }], active: HOME_PATH }
}

function restorableTab(location: unknown): WorkspaceTab | undefined {
  if (typeof location !== 'string') return
  const end = location.search(/[?#]/)
  const sourcePath = end === -1 ? location : location.slice(0, end)
  const path = canonicalPath(sourcePath)
  if (!pageFor(path)) return
  return { path, location: path + (end === -1 ? '' : location.slice(end)) }
}

export function restoreTabs(raw: string | null, canOpen: CanOpen): WorkspaceTabs {
  const state = initialTabs()
  try {
    const parsed = JSON.parse(raw ?? 'null')
    if (!parsed || typeof parsed !== 'object') return state
    const locations = Array.isArray(parsed.tabs)
      ? parsed.tabs.map((tab: { location?: string } | null) => tab?.location)
      : Object.values(parsed).flatMap((group: unknown) => {
        const paths = (group as { paths?: unknown } | null)?.paths
        return Array.isArray(paths) ? paths : []
      })
    for (const location of locations) {
      const tab = restorableTab(location)
      if (tab && canOpen(tab.path) && !state.tabs.some(existing => existing.path === tab.path)) state.tabs.push(tab)
    }
    const active = restorableTab(parsed.active)?.path
    state.active = state.tabs.find(tab => tab.path === active)?.path ?? HOME_PATH
  } catch {
    return state
  }
  return state
}

export function visitPage(state: WorkspaceTabs, location: string, canOpen: CanOpen) {
  const tab = restorableTab(location)
  if (!tab || !canOpen(tab.path)) return
  const existing = state.tabs.find(item => item.path === tab.path)
  if (existing) existing.location = tab.location
  else state.tabs.push(tab)
  state.active = tab.path
}

export function pruneTabs(state: WorkspaceTabs, canOpen: CanOpen) {
  state.tabs = state.tabs.filter(tab => canOpen(tab.path))
  if (!state.tabs.some(tab => tab.path === state.active)) state.active = HOME_PATH
}

export function closePage(state: WorkspaceTabs, path: string) {
  if (path === HOME_PATH) return
  const index = state.tabs.findIndex(tab => tab.path === path)
  if (index < 0) return
  state.tabs.splice(index, 1)
  if (state.active !== path) return
  const next = state.tabs[Math.min(index, state.tabs.length - 1)]
  state.active = next?.path ?? HOME_PATH
  return next?.location ?? HOME_PATH
}

export function closeWorkspaceTabs(state: WorkspaceTabs, keepPath = HOME_PATH) {
  state.tabs = state.tabs.filter(tab => tab.path === HOME_PATH || tab.path === keepPath)
  const next = state.tabs.find(tab => tab.path === keepPath) ?? state.tabs[0]
  state.active = next.path
  return next.location
}
