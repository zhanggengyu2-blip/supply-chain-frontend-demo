import type { Database, Row } from './seed.ts'
import { currentRole, handlePlatform } from './open-platform.ts'
import {
  businessPages, DEPARTMENTS_PATH, grantablePaths, HOME_PATH, menuPathFor, PLATFORMS_PATH, USERS_PATH
} from '../config/workspaces.ts'

export type Department = { id: number; name: string; remark: string; menuPaths: string[] }
export type User = {
  id: number
  name: string
  username: string
  departmentId: number | null
  enabled: boolean
  kind: 'administrator' | 'provider' | 'member'
}

const allowedMenus = new Set(grantablePaths)
const adminPages = new Set([DEPARTMENTS_PATH, USERS_PATH])
const departmentRows = (db: Database) => db.tables['organization/department'] as Department[]
const userRows = (db: Database) => db.tables['organization/user'] as User[]

export function initializeOrganization(db: Database) {
  if (db.tables['organization/session']) return false
  db.tables['organization/department'] = [
    { name: '采购部', module: 'ERP', id: 1 },
    { name: '销售部', module: 'OMS', id: 2 },
    { name: '仓库部', module: 'WMS', id: 3 }
  ].map(department => ({
    id: department.id, name: department.name, remark: '',
    menuPaths: businessPages.filter(page =>
      allowedMenus.has(page.path) &&
      (page.module === department.module || page.sharedWith?.includes(department.module))
    ).map(page => page.path)
  }))
  db.tables['organization/user'] = [
    { id: 1, name: '平台管理员', username: 'admin', departmentId: null, enabled: true, kind: 'administrator' },
    { id: 2, name: '服务商管理员', username: 'provider', departmentId: null, enabled: true, kind: 'provider' },
    { id: 3, name: '林筱', username: 'linxiao', departmentId: 1, enabled: true, kind: 'member' },
    { id: 4, name: '周明远', username: 'zhoumingyuan', departmentId: 2, enabled: true, kind: 'member' },
    { id: 5, name: '赵宇航', username: 'zhaoyuhang', departmentId: 3, enabled: true, kind: 'member' }
  ]
  db.tables['organization/session'] = [{ userId: currentRole(db) === 'provider' ? 2 : 1 }]
  return true
}

export function organizationState(db: Database) {
  const departments = departmentRows(db)
  const users = userRows(db)
  const userId = db.tables['organization/session'][0].userId
  const user = users.find(item => item.id === userId && item.enabled)
  const department = departments.find(item => item.id === user?.departmentId)
  return { departments, users, user, department }
}

export type OrganizationState = ReturnType<typeof organizationState>

export function canOpenPage(state: OrganizationState, path: string) {
  const menuPath = menuPathFor(path)
  if (menuPath === HOME_PATH) return true
  if (menuPath === PLATFORMS_PATH) return state.user?.kind === 'provider'
  if (adminPages.has(menuPath)) return state.user?.kind === 'administrator'
  if (!allowedMenus.has(menuPath)) return false
  return state.user?.kind === 'administrator' ||
    (state.user?.kind === 'member' && Boolean(state.department?.menuPaths.includes(menuPath)))
}

const clean = (value: unknown) => typeof value === 'string' ? value.trim() : ''

export function handleOrganization(db: Database, key: string, action: string, data: Row) {
  const { user, users, departments } = organizationState(db)
  if (key === 'organization/session' && action === 'select') {
    const target = users.find(item => item.id === Number(data.id) && item.enabled)
    if (!target) throw Error('该账号不可用。')
    handlePlatform(db, 'platform/role', 'set', {}, { role: target.kind === 'provider' ? 'provider' : 'merchant' })
    db.tables['organization/session'][0].userId = target.id
    return target.id
  }
  if (user?.kind !== 'administrator') throw Error('当前用户没有部门和用户管理权限。')

  if (key === 'organization/department') {
    const current = departments.find(item => item.id === Number(data.id))
    if (action === 'delete') {
      if (!current) throw Error('部门不存在。')
      if (users.some(item => item.departmentId === current.id)) throw Error('请先调整该部门成员的所属部门。')
      departments.splice(departments.indexOf(current), 1)
      return current.id
    }
    if (action !== 'save') throw Error('不支持此部门操作。')
    if (data.id != null && !current) throw Error('部门不存在。')
    const name = clean(data.name)
    if (!name || name.length > 40) throw Error('请输入 1–40 个字符的部门名称。')
    if (departments.some(item => item.id !== current?.id && item.name === name)) throw Error('该部门名称已存在。')
    if (!Array.isArray(data.menuPaths) || data.menuPaths.some(path => !allowedMenus.has(path))) {
      throw Error('所选菜单已变更，请重新选择。')
    }
    const fields = { name, remark: clean(data.remark), menuPaths: [...new Set<string>(data.menuPaths)] }
    if (current) Object.assign(current, fields)
    else departments.push({ id: db.sequence++, ...fields })
    return current?.id ?? departments.at(-1)!.id
  }

  if (key === 'organization/user' && action === 'save') {
    const current = users.find(item => item.id === Number(data.id))
    if (data.id != null && !current) throw Error('用户不存在。')
    if (current && current.kind !== 'member') throw Error('管理账号由平台维护。')
    const name = clean(data.name), username = clean(data.username)
    if (!name || name.length > 40) throw Error('请输入 1–40 个字符的姓名。')
    if (!/^[a-zA-Z0-9_.-]{2,32}$/.test(username)) throw Error('账号须使用 2–32 位字母、数字、下划线、点或连字符。')
    if (users.some(item => item.id !== current?.id && item.username.toLowerCase() === username.toLowerCase())) {
      throw Error('该账号已存在。')
    }
    const department = departments.find(item => item.id === Number(data.departmentId))
    if (!department) throw Error('请选择所属部门。')
    if (typeof data.enabled !== 'boolean') throw Error('请选择用户状态。')
    const fields = { name, username, departmentId: department.id, enabled: data.enabled }
    if (current) Object.assign(current, fields)
    else users.push({ id: db.sequence++, kind: 'member', ...fields })
    return current?.id ?? users.at(-1)!.id
  }
  throw Error('不支持此组织管理操作。')
}
