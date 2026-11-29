import type {Database,Row} from './seed.ts'
import {PLATFORM_PROFILES} from '../config/platforms.ts'
export {PLATFORM_PROFILES,APP_STATES,AUTH_STATES,PERMISSIONS,PERMISSION_STATES} from '../config/platforms.ts'
const rows=(db:Database,key:string)=>db.tables[key]||[]
export const currentRole=(db:Database)=>rows(db,'platform/session')[0]?.role||'merchant'
const provider=(db:Database)=>{if(currentRole(db)!=='provider')throw new Error('仅服务商管理员可管理开放平台应用。')}
export const appFor=(db:Database,platform:string)=>rows(db,'platform/app').find(x=>x.platform===platform)
const fingerprint=(app:Row)=>JSON.stringify([app.name,app.type,app.appId,app.callbackUrl,app.publication,app.permissions,app.secretConfigured,app.generation])
export function checkItems(app:Row):Row[]{
 const p=PLATFORM_PROFILES[app.platform]
 let callback=false;try{const u=new URL(app.callbackUrl);callback=u.protocol==='https:'&&(u.hostname==='example.com'||u.hostname.endsWith('.example.com'))&&!u.username&&!u.password&&!u.search&&!u.hash}catch{}
 return [
  {label:'应用基础信息',passed:!!app.name&&/^EXAMPLE_[A-Z0-9_-]+$/.test(app.appId||''),reason:'仅填写EXAMPLE_开头的示例应用标识'},
  {label:'第三方服务应用类型',passed:app.type===p.eligibleType,reason:`当前多商家接入需要${p.eligibleType}`},
  {label:'凭证配置状态',passed:app.secretConfigured===true,reason:'请配置示例凭证状态，不保存原始密钥'},
  {label:'回调地址',passed:callback,reason:'请使用https及example.com域名下的示例回调地址'},
  {label:'发布记录',passed:app.publication==='published',reason:'本地发布记录须为已发布；不会向平台提交审核'},
  ...['orders','products','shop'].map(key=>({label:({orders:'订单查询',products:'商品查询',shop:'店铺查询'} as Row)[key]+'权限',passed:app.permissions?.[key]==='granted',reason:'请维护接口权限记录'}))
 ]
}
export function appBlockReason(db:Database,platform:string):string {
 const app=appFor(db,platform)
 if(!app||app.status==='unconfigured')return '该平台应用尚未完成配置，请联系系统管理员。'
 if(!app.enabled||app.status==='disabled')return '服务商已停用该平台应用，请联系系统管理员。'
 if(app.status!=='ready'||app.checkedFingerprint!==fingerprint(app)||checkItems(app).some(x=>!x.passed))return '该平台应用尚未达到可授权状态，请联系系统管理员检查配置、发布记录和接口权限。'
 return ''
}
export function shopBlockReason(db:Database,shop:Row):string {
 const blocked=appBlockReason(db,shop.platform);if(blocked)return blocked
 if(shop.connection==='unbound'||shop.authorizationStatus==='unbound')return '店铺已解除绑定，请重新授权。'
 if(!shop.enabled)return '店铺已停用，请启用后同步。'
 if(shop.connection!=='connected'||shop.authorizationStatus!=='authorized')return '店铺未授权或授权失败，请重新授权。'
 if(shop.authorizationExpiresAt&&shop.authorizationExpiresAt<=Date.now())return '店铺授权已失效，请重新授权。'
 const app=appFor(db,shop.platform)!
 if(shop.appGeneration!==app.generation)return '应用身份配置已变更，请重新授权店铺。'
 return ''
}
export function initializePlatformSettings(db:Database):Database {
 db.tables['platform/session']??=[{id:1,role:'merchant'}]
 if(!db.tables['platform/app'])db.tables['platform/app']=Object.entries(PLATFORM_PROFILES).map(([platform,p],i)=>{
  const ready=['taobao','pdd'].includes(platform)
  const app:Row={id:9201+i,platform,name:ready?'澄禾供应链协同':'' ,type:p.eligibleType,appId:ready?p.exampleId:'',callbackUrl:ready?`https://oms.example.com/oauth/${platform}/callback`:'',publication:ready?'published':'draft',secretConfigured:ready,enabled:true,status:ready?'ready':'unconfigured',generation:1,permissions:Object.fromEntries(['orders','products','shop','shipping'].map(key=>[key,ready?'granted':'unrequested'])),updateTime:Date.now(),checks:[]}
  if(ready){app.checks=checkItems(app);app.checkedFingerprint=fingerprint(app)}return app
 })
 db.tables['platform/auth-session']??=[]
 db.tables['platform/merchant-shop']??=Object.entries(PLATFORM_PROFILES).flatMap(([platform,p],i)=>[
  {id:9401+i*2,platform,code:`SHOP-${i+1}`,name:`澄禾${p.name}旗舰店`},
  {id:9402+i*2,platform,code:`${platform.toUpperCase()}-STORE-002`,name:`澄禾${p.name}生活馆`}
 ])
 for(const shop of rows(db,'oms/shop')){
  if(!rows(db,'platform/merchant-shop').some(x=>x.platform===shop.platform&&x.code===shop.code))rows(db,'platform/merchant-shop').push({id:db.sequence++,platform:shop.platform,code:shop.code,name:shop.name})
  shop.authorizationStatus??=shop.connection==='connected'?'authorized':shop.connection==='unbound'?'unbound':'unauthorized'
  shop.appGeneration??=1;shop.authorizationExpiresAt??=shop.authorizationStatus==='authorized'?Date.now()+30*86400000:null
 }
 return db
}
export function handlePlatform(db:Database,key:string,action:string,params:Row,data:Row):any {
 if(key==='platform/role'&&action==='set'){
  if(!['merchant','provider'].includes(data.role))throw new Error('角色无效。')
  rows(db,'platform/session')[0].role=data.role;return {role:data.role}
 }
 provider(db)
 const app=appFor(db,String(data.platform||params.platform));if(!app)throw new Error('平台配置不存在。')
 if(Object.keys(data).some(key=>/secret|token/i.test(key)))throw new Error('不接收原始密钥或令牌，只能配置示例凭证状态。')
 if(action==='save'){
  const next={name:String(data.name||'').trim(),type:String(data.type),appId:String(data.appId||'').trim(),callbackUrl:String(data.callbackUrl||'').trim(),publication:String(data.publication)}
  if(!next.name||!/^EXAMPLE_[A-Z0-9_-]+$/.test(next.appId)||!PLATFORM_PROFILES[app.platform].types.includes(next.type))throw new Error('请填写应用名称、有效应用类型及EXAMPLE_开头的示例应用标识。')
  let u:URL;try{u=new URL(next.callbackUrl)}catch{throw new Error('回调地址格式无效。')}
  if(u.protocol!=='https:'||!(u.hostname==='example.com'||u.hostname.endsWith('.example.com'))||u.username||u.password||u.search||u.hash)throw new Error('请使用example.com域名下的HTTPS示例回调地址。')
  if(!['draft','under_review','published','rejected'].includes(next.publication))throw new Error('发布记录无效。')
  const permissions:Row={};for(const key of ['orders','products','shop','shipping']){if(!['unrequested','pending','granted','rejected'].includes(data.permissions?.[key]))throw new Error('接口权限状态无效。');permissions[key]=data.permissions[key]}
  if(app.appId!==next.appId||app.type!==next.type||app.callbackUrl!==next.callbackUrl){app.generation++;app.secretConfigured=false}
  Object.assign(app,next,{permissions,enabled:true,status:next.publication==='under_review'?'pending_review':next.publication==='rejected'?'error':'configuring',checks:[],checkedFingerprint:null})
 }else if(action==='configure-credential'){
  app.secretConfigured=true;app.checkedFingerprint=null;if(app.status!=='disabled')app.status='configuring'
 }else if(action==='check'){
  if(!app.enabled)throw new Error('应用已停用，请先启用。')
  app.checks=checkItems(app);const passed=app.checks.every((x:Row)=>x.passed)
  app.status=passed?'ready':app.publication==='under_review'?'pending_review':'error';app.checkedFingerprint=passed?fingerprint(app):null
 }else if(action==='disable'){app.enabled=false;app.status='disabled'}
 else if(action==='enable'){app.enabled=true;app.status='configuring';app.checkedFingerprint=null}
 else throw new Error('该应用配置操作暂未开放。')
 app.updateTime=Date.now();return app
}
