import {dispatch,snapshot} from '../src/mock/engine.ts'
import {PLATFORM_PROFILES} from '../src/config/platforms.ts'
export const setRole=(role:string)=>dispatch({url:'/platform/role/set',data:{role}})
export const configureApp=async(platform:string,overrides:any={})=>{
 await setRole('provider');const p=PLATFORM_PROFILES[platform]
 const form={name:'澄禾供应链协同',type:p.eligibleType,appId:p.exampleId,callbackUrl:`https://oms.example.com/oauth/${platform}/callback`,publication:'published',permissions:{orders:'granted',products:'granted',shop:'granted',shipping:'unrequested'},...overrides}
 await dispatch({url:'/platform/app/save',params:{platform},data:form})
 await dispatch({url:'/platform/app/configure-credential',params:{platform}})
 return dispatch({url:'/platform/app/check',params:{platform}})
}
export async function readyLegacyPlatforms(){
 for(const platform of ['jd','douyin']){
  await configureApp(platform)
  const shop=snapshot().tables['oms/shop'].find(x=>x.platform===platform)!
  await dispatch({url:'/oms/channel/authorize',params:{id:shop.id}})
 }
 await setRole('merchant')
}
