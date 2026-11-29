import {snapshot,dispatch} from '../mock/engine'
import {computed,onActivated,ref,shallowRef} from 'vue'
import {ElMessage} from 'element-plus'
import type {Row} from '../mock/seed'
import {isVirtualSalesSku} from '../mock/master-data'

export const display=(n:number|null|undefined,digits=2)=>n==null?'—':n.toLocaleString('zh-CN',{maximumFractionDigits:digits})
export const stamp=(v:number)=>new Date(v).toLocaleString('zh-CN',{hour12:false})
export function useProcurement(){
  const db=shallowRef(snapshot()),busy=ref(false)
  const products=computed(()=>db.value.tables['erp/product'].filter(p=>p.status===0&&!p.masterDataIssue&&!isVirtualSalesSku(db.value,p.id)))
  const warehouses=computed(()=>db.value.tables['erp/warehouse'])
  async function write(action:string,data:Row){
    if(busy.value)return
    busy.value=true
    try{const result=await dispatch({url:'/plan/'+action,data});db.value=snapshot();return result}
    catch(e){ElMessage.error(e instanceof Error?e.message:'操作未完成');return undefined}
    finally{busy.value=false}
  }
  const refresh = () => { db.value = snapshot() }
  onActivated(refresh)
  return {db,busy,products,warehouses,write,refresh}
}

