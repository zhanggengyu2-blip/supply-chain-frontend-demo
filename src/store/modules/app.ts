// 原 Pagination 的本地兼容层；不加载原系统的用户、租户和远程配置。
import { reactive } from 'vue'
const app = reactive({ currentSize: 'default' })
export const useAppStore = () => app
