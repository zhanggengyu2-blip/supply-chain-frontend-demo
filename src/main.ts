import { createApp } from 'vue'
import ElementPlus from 'element-plus'
import zhCn from 'element-plus/es/locale/lang/zh-cn'
import 'element-plus/dist/index.css'
import 'virtual:uno.css'
import './styles.css'
import router from './router'
import App from './App.vue'
import ContentWrap from './components/ContentWrap/src/ContentWrap.vue'
import Dialog from './components/Dialog/src/Dialog.vue'
import Pagination from './components/Pagination/index.vue'
import DictTag from './components/DictTag.vue'
import Icon from './components/Icon.vue'
import Echart from './components/Echart.vue'
import CountTo from './components/CountTo.vue'
import UploadFile from './components/UploadFile.vue'
import { ElMessage } from 'element-plus'

const app = createApp(App)
app.use(ElementPlus, {locale:zhCn}).use(router)
for (const [name, component] of Object.entries({ContentWrap,Dialog,Pagination,DictTag,Icon,Echart,CountTo,UploadFile})) app.component(name,component)
app.directive('hasPermi', {}) // 固定演示身份；不是实际权限控制。
app.config.errorHandler = (error) => { console.error(error); ElMessage.error('页面加载失败，请刷新页面后重试。') }
app.mount('#app')
