import {test,beforeEach} from 'node:test'
import assert from 'node:assert/strict'
import {dispatch,resetDatabase,snapshot} from '../src/mock/engine.ts'
import {initializePlatformSettings,appBlockReason} from '../src/mock/open-platform.ts'
import {configureApp,setRole} from './platform-fixtures.ts'
const auth=(action:string,id?:number,data:any={})=>dispatch({url:`/oms/authorization/${action}`,params:{id},data})
const app=(action:string,platform='douyin',data:any={})=>dispatch({url:`/platform/app/${action}`,params:{platform},data})
const channel=(action:string,id?:number,data:any={})=>dispatch({url:`/oms/channel/${action}`,params:{id},data})
const state=()=>snapshot(),application=(platform='douyin')=>state().tables['platform/app'].find(x=>x.platform===platform)!
async function authorize(platform='douyin',shopId?:number,outcome='success'){
 const session=await auth('start',undefined,{platform,shopId})
 const shop=shopId?state().tables['oms/shop'].find(x=>x.id===shopId):undefined
 const identities=state().tables['platform/merchant-shop'].filter(x=>x.platform===platform&&(!shop||x.code===shop.code))
 return auth('result',session.id,{outcome,merchantShopId:identities.at(-1)!.id})
}
const act=(action:string,id:number,data:any={})=>dispatch({url:`/oms/order/${action}`,params:{id},data})
beforeEach(()=>resetDatabase())

test('A 服务商应用配置、示例凭证与本地检查后才能可授权',async()=>{
 assert.equal(application().status,'unconfigured');assert.match(appBlockReason(state(),'douyin'),/未完成配置/)
 const configured=await configureApp('douyin');assert.equal(configured.status,'ready');assert.equal(configured.checks.every((x:any)=>x.passed),true)
 assert.equal(appBlockReason(state(),'douyin'),'');assert.equal(state().tables['oms/shop'].find(x=>x.platform==='douyin')!.authorizationStatus,'authorized')
 assert.match(state().tables['oms/shop'].find(x=>x.platform==='douyin')!.appGeneration.toString(),/1/)
})
test('应用配置角色限制、待审核与配置异常都不能授权',async()=>{
 await assert.rejects(app('configure-credential'),/服务商管理员/)
 assert.equal((await configureApp('douyin',{publication:'under_review'})).status,'pending_review')
 await assert.rejects(auth('start',undefined,{platform:'douyin'}),/尚未达到/)
 assert.equal((await configureApp('douyin',{permissions:{orders:'pending',products:'granted',shop:'granted',shipping:'unrequested'}})).status,'error')
 await assert.rejects(auth('start',undefined,{platform:'douyin'}))
 assert.equal((await configureApp('douyin',{type:'自用型应用'})).status,'error')
})
test('B 商家授权成功后自动获取店铺身份，确认绑定后可同步并保留来源',async()=>{
 await configureApp('douyin');await setRole('merchant')
 const before=state().tables['oms/shop'].length,session=await authorize()
 assert.equal(state().tables['oms/shop'].length,before)
 const shop=await auth('bind',session.id);assert.equal(shop.code,'DOUYIN-STORE-002');assert.equal(shop.authorizationStatus,'authorized')
 const log=await channel('sync',shop.id);assert.equal(log.created,2)
 const order=state().tables['oms/order'].find(x=>x.id===log.details.find((x:any)=>x.status==='created').omsOrderId)!
 assert.equal(order.platform,'douyin');assert.equal(order.shopId,shop.id);assert.ok(order.sourceBusinessNo)
})
test('C 京东未配置时不能开始授权或绕过旧入口同步',async()=>{
 await assert.rejects(auth('start',undefined,{platform:'jd'}),/尚未完成/)
 await assert.rejects(channel('authorize',9102),/尚未完成/)
 await assert.rejects(channel('sync',9102),/尚未完成/)
})
for(const outcome of ['rejected','cancelled','timeout','failed'])test(`D 授权结果${outcome}阻止同步，重新授权成功恢复`,async()=>{
 const failed=await authorize('taobao',9101,outcome);assert.equal(failed.status,outcome)
 await assert.rejects(channel('sync',9101),/未授权|失败/);await assert.rejects(auth('bind',failed.id))
 const restored=await authorize('taobao',9101);const shop=await auth('bind',restored.id)
 assert.equal(shop.id,9101);assert.equal((await channel('sync',9101)).created,2)
})
test('E 应用停用阻止授权、同步和失败重试，但保留历史数据与订单履约链',async()=>{
 const first=await channel('sync',9101),id=first.details[0].omsOrderId
 await act('review',id);await act('allocate',id,{warehouseId:1})
 const erpId=state().tables['oms/order'].find(x=>x.id===id)!.erpOrderId
 await setRole('provider');await app('disable','taobao')
 await assert.rejects(auth('start',undefined,{platform:'taobao'}),/停用/)
 await assert.rejects(channel('sync',9101),/停用/);await assert.rejects(channel('retry',first.id),/停用/)
 assert.equal(state().tables['oms/shop'].find(x=>x.id===9101)!.authorizationStatus,'authorized')
 await act('pick',id);await act('verify',id)
 await dispatch({url:'/wms/shipment-order/complete',params:{id:state().tables['oms/order'].find(x=>x.id===id)!.taskId}})
 assert.equal(state().tables['oms/order'].find(x=>x.id===id)!.status,'completed')
 assert.equal(state().tables['erp/sale-order'].find(x=>x.id===erpId)!.outCount,1)
})
test('E 解除绑定保留来源映射和OMS历史，再授权复用原店铺且不重复订单',async()=>{
 await channel('sync',9101);const count=state().tables['oms/order'].length,maps=state().tables['oms/source-map'].length
 await channel('unbind',9101);await assert.rejects(channel('sync',9101),/解除/)
 const session=await authorize('taobao',9101);assert.equal((await auth('bind',session.id)).id,9101)
 assert.equal((await channel('sync',9101)).created,0);assert.equal(state().tables['oms/order'].length,count);assert.equal(state().tables['oms/source-map'].length,maps)
})
test('F 重复授权回调、重复绑定和并行授权同店铺不会增加有效记录',async()=>{
 const one=await authorize('taobao'),two=await authorize('taobao')
 const first=await auth('bind',one.id),second=await auth('bind',two.id)
 assert.equal(first.id,second.id);assert.equal((await auth('bind',one.id)).id,first.id)
 await assert.rejects(auth('result',one.id,{outcome:'success',merchantShopId:9402}),/已有结果/)
 assert.equal(state().tables['oms/shop'].filter(x=>x.platform==='taobao'&&x.code==='TAOBAO-STORE-002').length,1)
})
test('授权失效不改变应用状态；恢复后可同步',async()=>{
 await auth('expire',9101);assert.equal(application('taobao').status,'ready')
 await assert.rejects(channel('sync',9101),/未授权|失败|失效/)
 const session=await authorize('taobao',9101);await auth('bind',session.id);assert.equal((await channel('sync',9101)).created,2)
})
test('应用身份变更使旧授权不适用；未完成请求不能跨配置版本绑定',async()=>{
 const session=await authorize('taobao');await configureApp('taobao',{appId:'EXAMPLE_TB_NEW'})
 await assert.rejects(auth('bind',session.id),/已变更/)
 await assert.rejects(channel('sync',9101),/已变更/)
 const fresh=await authorize('taobao',9101);await auth('bind',fresh.id);assert.equal((await channel('sync',9101)).created,2)
})
test('不保存任何原始密钥或Token，拒绝含凭据的回调URL',async()=>{
 await configureApp('douyin');const before=JSON.stringify(state())
 await assert.rejects(app('save','douyin',{appSecret:'private-input-that-must-not-persist'}),/不接收/)
 await assert.rejects(configureApp('douyin',{callbackUrl:'https://u:p@oms.example.com/callback?access_token=private-input'}),/示例回调/)
 assert.ok(!JSON.stringify(state()).includes('private-input'));assert.equal(JSON.stringify(state()),before)
 assert.ok(application().secretConfigured);assert.ok(!('appSecret' in application()));assert.ok(!('accessToken' in application()))
})
test('F 新表兼容迁移不覆盖原有订单，持久化重载保留应用/店铺/映射',async()=>{
 const legacy=state();for(const key of ['platform/session','platform/app','platform/auth-session','platform/merchant-shop'])delete legacy.tables[key]
 const ids=legacy.tables['oms/order'].map(x=>x.id);legacy.tables['wms/inventory'][0].quantity=37
 initializePlatformSettings(legacy);initializePlatformSettings(legacy)
 assert.deepEqual(legacy.tables['oms/order'].map(x=>x.id),ids);assert.equal(legacy.tables['wms/inventory'][0].quantity,37);assert.equal(legacy.tables['platform/app'].length,4)
 const map=new Map<string,string>();Object.defineProperty(globalThis,'localStorage',{value:{getItem:(k:string)=>map.get(k)||null,setItem:(k:string,v:string)=>map.set(k,v)},configurable:true})
 try{resetDatabase();await configureApp('douyin');await setRole('merchant');const session=await authorize();const shop=await auth('bind',session.id);await channel('sync',shop.id)
 const restored=(await import('../src/mock/engine.ts?platform-auth-reload')).snapshot()
 assert.equal(restored.tables['platform/app'].find(x=>x.platform==='douyin')!.status,'ready');assert.equal(restored.tables['oms/shop'].find(x=>x.id===shop.id)!.authorizationStatus,'authorized');assert.equal(restored.tables['oms/source-map'].length,2)
 }finally{delete (globalThis as any).localStorage}
})
