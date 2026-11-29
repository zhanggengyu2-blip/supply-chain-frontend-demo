// 保留原 API 的调用形状，所有请求直接分发到浏览器内存；不创建 Axios/fetch/XHR。
import { dispatch } from '@/mock/engine'
import { ElMessage } from 'element-plus'
async function request(option:any):Promise<any>{
  try{return await dispatch(option)}catch(error){ElMessage.error(error instanceof Error?error.message:'操作失败，请稍后重试');throw error}
}
export default { get:request, post:request, put:request, delete:request, download:request,
  upload:async()=>{throw new Error('附件上传功能暂未开放。')} }
