import { ElMessage, ElMessageBox, ElNotification } from 'element-plus'
export function useI18n() {
  const labels: Record<string, string> = {
    'action.create': '新增', 'action.update': '编辑', 'action.detail': '详情',
    'common.createSuccess': '新增成功', 'common.updateSuccess': '修改成功',
    'common.delSuccess': '删除成功', 'common.confirmTitle': '操作确认',
    'common.ok': '确认', 'common.cancel': '取消', 'common.delMessage': '确定删除这条数据吗？',
    'common.exportMessage': '确认导出当前筛选结果？', 'common.index': '序号',
    'common.sum': '合计', 'common.submit': '提交', 'common.close': '关闭'
  }
  return { t: (key: string) => labels[key] || key }
}
export function useMessage() {
  const confirm = (text: string, title = '操作确认') => ElMessageBox.confirm(text, title, {
    confirmButtonText: '确认', cancelButtonText: '取消', type: 'warning'
  })
  return {
    info: ElMessage.info, error: ElMessage.error, success: ElMessage.success, warning: ElMessage.warning,
    confirm, delConfirm: (text?: string) => confirm(text || '确定删除这条数据吗？'),
    exportConfirm: () => confirm('确认导出当前筛选结果？'),
    alert: (text: string) => ElMessageBox.alert(text, '操作提示'),
    alertError: (text: string) => ElMessageBox.alert(text, '操作提示', { type: 'error' }),
    notify: ElNotification.info, notifySuccess: ElNotification.success,
    notifyError: ElNotification.error, prompt: ElMessageBox.prompt
  }
}
export const useUserStore = () => ({ user: { id: 1, nickname: '供应链管理员' }, getUser: { id: 1, nickname: '供应链管理员' } })
export const useUserStoreWithOut = useUserStore
