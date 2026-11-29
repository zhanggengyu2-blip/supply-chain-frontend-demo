import {snapshot} from '../mock/engine'
import {currentRole,appBlockReason} from '../mock/open-platform'
import request from '../config/axios'
export {PLATFORM_PROFILES,APP_STATES,AUTH_STATES,PERMISSIONS,PERMISSION_STATES} from '../config/platforms'
export const readRole=()=>currentRole(snapshot())
export const changeRole=(role:string)=>request.post({url:'/platform/role/set',data:{role}})
export const readApps=()=>{const db=snapshot();return db.tables['platform/app'].map(app=>({...app,blockReason:appBlockReason(db,app.platform)}))}
export const appAction=(action:string,platform:string,data:any={})=>request.post({url:`/platform/app/${action}`,params:{platform},data})
