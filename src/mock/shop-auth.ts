import type {Database,Row} from './seed.ts'
import {appFor,appBlockReason} from './open-platform.ts'
import {createAuthorizedShop} from './channels.ts'
const rows=(db:Database,key:string)=>db.tables[key]||[]
const find=(db:Database,key:string,id:any)=>{const row=rows(db,key).find(x=>x.id===Number(id));if(!row)throw new Error('授权记录不存在。');return row}
export function handleAuthorization(db:Database,action:string,params:Row,data:Row):any {
 if(action==='expire'){
  const shop=find(db,'oms/shop',params.id);shop.authorizationStatus='expired';shop.authorizationExpiresAt=Date.now()-1;return shop
 }
 if(action==='start'){
  const platform=String(data.platform),reason=appBlockReason(db,platform);if(reason)throw new Error(reason)
  const shop=data.shopId?find(db,'oms/shop',data.shopId):undefined
  if(shop&&shop.platform!==platform)throw new Error('店铺所属平台不匹配。')
  const session={id:db.sequence++,platform,shopId:shop?.id,appGeneration:appFor(db,platform)!.generation,status:'pending',createTime:Date.now(),deadline:Date.now()+5*60000}
  rows(db,'platform/auth-session').unshift(session);return session
 }
 const session=find(db,'platform/auth-session',params.id)
 const reason=appBlockReason(db,session.platform);if(reason)throw new Error(reason)
 if(session.appGeneration!==appFor(db,session.platform)!.generation)throw new Error('应用配置已变更，请重新发起授权。')
 if(action==='result'){
  if(session.status!=='pending')throw new Error('该授权请求已有结果，请重新发起。')
  if(!['success','rejected','cancelled','timeout','failed'].includes(data.outcome))throw new Error('授权结果无效。')
  const outcome=session.deadline<=Date.now()?'timeout':data.outcome
  if(outcome==='success'){
   const identity=find(db,'platform/merchant-shop',data.merchantShopId)
   if(identity.platform!==session.platform)throw new Error('平台返回的店铺身份不匹配。')
   if(session.shopId){const shop=find(db,'oms/shop',session.shopId);if(identity.code!==shop.code)throw new Error('重新授权必须使用原店铺账号。')}
   Object.assign(session,{status:'authorized',merchantShopId:identity.id,authorizedTime:Date.now(),authorizationExpiresAt:Date.now()+30*86400000})
  }else{
   session.status=outcome
   if(session.shopId){const shop=find(db,'oms/shop',session.shopId);shop.authorizationStatus=outcome;shop.connection='pending'}
  }
  session.finishTime=Date.now();return session
 }
 if(action==='bind'){
  if(session.status==='bound')return find(db,'oms/shop',session.boundShopId)
  if(session.status!=='authorized'||session.authorizationExpiresAt<=Date.now())throw new Error('请先完成有效的店铺授权。')
  const identity=find(db,'platform/merchant-shop',session.merchantShopId)
  const shop=createAuthorizedShop(db,identity,session)
  session.status='bound';session.boundShopId=shop.id;return shop
 }
 throw new Error('授权操作无效。')
}
