// 在 DOM 测试环境加载实际生产构建；用于导航与交互回归，不冒充浏览器视觉验收。
import {Window} from 'happy-dom'
import fs from 'node:fs/promises'
import {pathToFileURL} from 'node:url'
import path from 'node:path'
import assert from 'node:assert/strict'
const root=path.resolve(import.meta.dirname,'..')
const window=new Window({url:'http://127.0.0.1:8790/',settings:{enableJavaScriptEvaluation:false,disableCSSFileLoading:true,disableJavaScriptFileLoading:true}})
for(const key of ['window','document','navigator','location','history','Storage','StorageEvent','localStorage','sessionStorage','HTMLElement','Element','Document','SVGElement','Node','Text','Comment','ShadowRoot','Event','CustomEvent','MouseEvent','KeyboardEvent','MutationObserver','ResizeObserver','DOMParser','CSS','getComputedStyle','requestAnimationFrame','cancelAnimationFrame']){
  const value=key==='window'?window:window[key]
  Object.defineProperty(globalThis,key,{value:typeof value==='function'&&['getComputedStyle','requestAnimationFrame','cancelAnimationFrame'].includes(key)?value.bind(window):value,configurable:true,writable:true})
}
for(const key of Object.getOwnPropertyNames(window).filter(k=>/^(HTML|SVG)/.test(k))){if(typeof window[key]==='function')Object.defineProperty(globalThis,key,{value:window[key],configurable:true,writable:true})}
window.scrollTo=()=>{}
window.HTMLCanvasElement.prototype.getContext=()=>({measureText:text=>({width:String(text).length*8}),font:'12px sans-serif'})
const assets=await fs.readdir(path.join(root,'dist/assets'))
document.body.innerHTML='<div id="app"></div>'
for(const name of assets.filter(x=>x.endsWith('.css'))){const link=document.createElement('link');link.rel='stylesheet';link.href=pathToFileURL(path.join(root,'dist/assets',name)).href;document.head.append(link)}
const html=await fs.readFile(path.join(root,'dist/index.html'),'utf8'),entry=html.match(/<script[^>]+src="([^"]+)"/)[1]
const errors=[];const originalError=console.error;console.error=(...args)=>{errors.push(args.map(String).join(' '));originalError(...args)}
const requests=[]
globalThis.fetch=async url=>{
  requests.push(String(url))
  throw new Error('Unexpected network request: '+url)
}
await import(pathToFileURL(path.resolve(root,'dist',entry)).href)
const tick=()=>new Promise(resolve=>setTimeout(resolve,100))
async function until(fn,label){for(let i=0;i<80;i++){if(fn())return;await tick()}console.log('TIMEOUT STATE',window.location.href,document.querySelector('main')?.textContent.slice(0,600));throw new Error('Timeout: '+label)}
const text=element=>element?.textContent.replace(/\s+/g,'').trim()||''
const shown=element=>{
  for(let el=element;el;el=el.parentElement) if(el.hidden||el.style.display==='none'||el.style.visibility==='hidden')return false
  return true
}
const button=(name,scope=document)=>[...scope.querySelectorAll('button')].find(el=>shown(el)&&text(el)===name.replace(/\s+/g,''))
const header=()=>document.querySelector('main h1')?.textContent
const sidebar=()=>document.querySelector('.sidebar')
const dialog=(title)=>[...document.querySelectorAll('.el-dialog')].find(el=>shown(el)&&text(el.querySelector('.el-dialog__title'))===title)
async function click(name,scope){const target=button(name,scope);assert.ok(target,'找不到按钮 '+name);target.click();await tick()}
async function navigate(hash,title){
  const router=document.querySelector('#app').__vue_app__.config.globalProperties.$router
  await router.push(hash)
  await until(()=>header()===title,title)
  await tick()
}
async function input(placeholder,value,scope=document){
  const el=scope.querySelector(`[placeholder="${placeholder}"]`)
  assert.ok(el,placeholder)
  el.value=value
  el.dispatchEvent(new window.Event('input',{bubbles:true}))
  await tick()
}
const domainNames=()=>[...sidebar().querySelectorAll('.domain-menu-button')].map(text)
const tabNames=()=>[...document.querySelectorAll('.page-tabs .page-tab-link')].map(text)
async function selectDropdown(trigger, list, name){
  document.querySelector(trigger).click()
  const option=()=>[...document.querySelectorAll(list)].find(el=>text(el)===name)
  await until(option,name)
  assert.notEqual(option().getAttribute('aria-disabled'),'true')
  option().click()
  await tick()
}
const account=(name)=>selectDropdown('[aria-label="账号与设置"]','.account-menu [role="menuitem"]',name)
const tabAction=(name)=>selectDropdown('[aria-label="页签管理"]','.tab-manager-menu [role="menuitem"]',name)
async function switchUser(name){
  await account('切换用户')
  await until(()=>dialog('切换用户'),'选择用户')
  const user=[...dialog('切换用户').querySelectorAll('.account-picker button')].find(el=>text(el.querySelector('strong'))===name)
  assert.ok(user,name)
  user.click()
  await until(()=>document.querySelector('.profile-trigger').title===name,name)
}

await until(()=>header()==='供应链总览','默认首页')
await until(()=>document.querySelectorAll('.metric').length===4,'总览指标加载')
assert.equal(document.querySelector('.workspace-tabs'),null)
assert.deepEqual(domainNames(),['概览','采购管理','销售与履约','渠道管理','仓储作业','库存管理','基础资料'])
const purchase=button('采购管理',sidebar())
purchase.dispatchEvent(new window.MouseEvent('mouseenter'))
await until(()=>document.querySelector('#navigation-flyout'),'悬停打开业务菜单')
assert.ok(text(document.querySelector('#navigation-flyout')).includes('采购订单'))
purchase.dispatchEvent(new window.MouseEvent('mouseleave'))
await until(()=>!document.querySelector('#navigation-flyout'),'离开后关闭预览')
await click('采购管理',sidebar())
const policy=[...document.querySelectorAll('#navigation-flyout a')].find(el=>text(el)==='补货策略设置')
assert.ok(policy)
policy.click()
await until(()=>header()==='补货策略设置','选择子菜单')
assert.equal(document.querySelector('#navigation-flyout'),null)
await until(()=>button('保存默认参数'),'补货策略参数区')
await navigate('/erp/purchase/supplier','供应商管理')
await until(()=>document.querySelectorAll('.el-table__body tbody tr').length>0,'供应商列表')
await click('新增');await until(()=>document.querySelector('[role="dialog"]'),'新增弹窗')
assert.ok(document.querySelector('[placeholder="请输入名称"]'))
await click('取 消',document.querySelector('[role="dialog"]'))
await navigate('/wms/md/warehouse','仓库管理')
await until(()=>document.querySelectorAll('.el-table__body tbody tr').length>0,'仓库列表')
await click('修改',document.querySelector('.el-table__body tbody tr'))
await until(()=>document.querySelector('[role="dialog"] [placeholder="请输入仓库名称"]')?.value==='华东中心仓','仓库编辑回填')
await click('取 消',document.querySelector('[role="dialog"] [placeholder="请输入仓库名称"]').closest('[role="dialog"]'))
assert.ok(tabNames().includes('供应商管理'))
assert.ok(tabNames().includes('仓库管理'))
await navigate('/erp/stock/stock','即时库存')
await click('展开筛选',document.querySelector('main'))
await input('输入单品名称或编号','收纳盒',document.querySelector('main'))
await click('查询',document.querySelector('main'))
await click('仓库管理',document.querySelector('.page-tabs'))
await until(()=>header()==='仓库管理','切换仓库页签')
await click('即时库存',document.querySelector('.page-tabs'))
await until(()=>header()==='即时库存','切回即时库存')
assert.equal(document.querySelector('main [placeholder="输入单品名称或编号"]').value,'收纳盒')
assert.ok(button('收起筛选',document.querySelector('main')))
await click('供应商管理',document.querySelector('.page-tabs'))
await until(()=>header()==='供应商管理','统一页签跨业务切换')
await tabAction('关闭其他页签')
assert.deepEqual(tabNames(),['供应链总览','供应商管理'])
await tabAction('关闭全部页签')
await until(()=>header()==='供应链总览','全部关闭后返回总览')
assert.deepEqual(tabNames(),['供应链总览'])
await navigate('/erp/planning/health','库存预警分析表')
assert.ok(!tabNames().includes('库存健康分析'))

await account('部门管理')
await until(()=>header()==='部门管理','从账号菜单进入部门管理')
await click('新增部门')
await until(()=>dialog('新增部门'),'部门表单')
await input('输入部门名称','履约协作部',dialog('新增部门'))
const menuGroup=[...dialog('新增部门').querySelectorAll('.el-tree-node__label')].find(el=>text(el)==='库存管理')
assert.ok(menuGroup)
menuGroup.click()
const checkbox=()=>[...dialog('新增部门').querySelectorAll('.el-tree-node__content')].find(el=>
  text(el.querySelector('.el-tree-node__label'))==='库存预警分析表')?.querySelector('input[type=checkbox]')
await until(checkbox,'展开具体可授权菜单')
checkbox().click()
await until(()=>text(dialog('新增部门')).includes('已选1项'),'勾选预警分析表')
await click('保存',dialog('新增部门'))
await until(()=>text(document.querySelector('main')).includes('履约协作部'),'部门已保存')
await account('用户管理')
await until(()=>header()==='用户管理','从账号菜单进入用户管理')
await click('新增用户')
await until(()=>dialog('新增用户'),'用户表单')
await input('输入姓名','孙洁',dialog('新增用户'))
await input('输入账号','sunjie',dialog('新增用户'))
const userDepartment=dialog('新增用户').querySelector('.el-select')
userDepartment.querySelector('.el-select__wrapper').click()
const departmentOption=()=>{
  const id=userDepartment.querySelector('[role="combobox"]').getAttribute('aria-controls')
  const options=document.getElementById(id)
  return [...(options?.querySelectorAll('.el-select-dropdown__item') ?? [])].find(el=>text(el)==='履约协作部')
}
await until(departmentOption,'部门可选')
departmentOption().click()
await until(()=>text(dialog('新增用户')).includes('继承履约协作部的1项菜单'),'已经选择所属部门')
await click('保存',dialog('新增用户'))
await until(()=>text(document.querySelector('main')).includes('孙洁'),'用户已保存')
await switchUser('孙洁')
await until(()=>header()==='供应链总览','无用户管理权限时回到总览')
assert.deepEqual(domainNames(),['概览','库存管理'])
assert.ok(!tabNames().includes('用户管理'))
await click('库存管理',sidebar())
assert.deepEqual([...document.querySelectorAll('#navigation-flyout a')].map(text),['库存预警分析表'])
await navigate('/wms/order/receipt','供应链总览')
await navigate('/oms/orders/8001','供应链总览')
await switchUser('周明远')
assert.deepEqual(domainNames(),['概览','销售与履约','渠道管理'])
await navigate('/oms/orders','履约订单')
await switchUser('服务商管理员')
await account('开放平台配置')
await until(()=>header()==='开放平台配置','服务商专用配置')
await switchUser('平台管理员')
await until(()=>header()==='供应链总览','切换账号自动清理专用页签')
await navigate('/oms','履约监控')
assert.equal(window.location.hash,'#/oms/home')
// OMS 实际页面交互：审核、分配和仓储确认，使用同一生产构建数据服务。
await navigate('/oms/orders/8001','订单详情')
await until(()=>button('审核',document.querySelector('main')),'OMS详情加载')
await click('审核',document.querySelector('main'))
await until(()=>button('分配仓库',document.querySelector('main')),'审核回写')
await click('分配仓库',document.querySelector('main'))
await until(()=>button('确认分配并下发'),'仓库分配弹窗')
await click('确认分配并下发')
await until(()=>button('作业处理',document.querySelector('main')),'任务创建并回填')
await click('作业处理',document.querySelector('main'))
await until(()=>button('确认拣货'),'作业弹窗')
await click('确认拣货');await until(()=>button('确认复核'),'拣货回写')
await click('确认复核');await until(()=>button('确认出库'),'复核回写')
await click('确认出库');await until(()=>document.querySelector('main').textContent.includes('履约完成'),'出库反馈')
const taskDialog=[...document.querySelectorAll('[role="dialog"]')].find(x=>shown(x)&&x.textContent.includes('仓储作业处理'))
await click('关闭',taskDialog)
// 从OMS进入WMS执行另一笔订单，再回OMS确认反馈，验证工作台间业务关联。
await navigate('/oms/orders/8002','订单详情')
await click('分配仓库',document.querySelector('main'))
await until(()=>button('确认分配并下发'),'第二笔仓库分配')
await click('确认分配并下发');await until(()=>button('前往 WMS 出库任务',document.querySelector('main')),'跨工作台任务入口')
await click('前往 WMS 出库任务',document.querySelector('main'))
await until(()=>header()==='出库管理','跳转WMS');await until(()=>button('作业处理',document.querySelector('main')),'WMS关联任务')
await click('作业处理',document.querySelector('main'));await until(()=>button('确认拣货'),'WMS作业弹窗')
await click('确认拣货');await until(()=>button('确认复核'),'WMS拣货回写')
await click('确认复核');await until(()=>button('确认出库'),'WMS复核回写')
await click('确认出库');await until(()=>!button('确认出库'),'WMS完成反馈')
const warehouseDialog=[...document.querySelectorAll('[role="dialog"]')].find(x=>shown(x)&&x.textContent.includes('仓储作业处理'))
await click('查看订单',warehouseDialog);await until(()=>header()==='订单详情','返回OMS')
assert.ok(document.querySelector('main').textContent.includes('履约完成'))
await navigate('/oms/orders','履约订单');await until(()=>document.querySelectorAll('.el-table__body tbody tr').length===10,'OMS分页')
await navigate('/oms/exceptions','异常管理');await until(()=>button('处理',document.querySelector('main')),'异常列表')
await click('处理',document.querySelector('main'))
await until(()=>document.querySelector('[placeholder="请填写核实情况、处理动作与结果"]'),'异常处理弹窗')
const resultField=document.querySelector('[placeholder="请填写核实情况、处理动作与结果"]')
resultField.value='库存待补齐，重新安排履约仓库';resultField.dispatchEvent(new window.Event('input',{bubbles:true}));await tick()
await click('确认处理');await until(()=>document.querySelector('main').textContent.includes('库存待补齐，重新安排履约仓库'),'异常结果回写')
// 多渠道接入：从实际页面新增店铺、确认接入、同步并履约。
async function processCurrentOrder(){
 await click('分配仓库',document.querySelector('main'));await until(()=>button('确认分配并下发'),'分配弹窗');await click('确认分配并下发')
 await until(()=>button('作业处理',document.querySelector('main')),'来源订单WMS任务');await click('作业处理',document.querySelector('main'))
 await until(()=>button('确认拣货'),'来源订单拣货');await click('确认拣货');await until(()=>button('确认复核'),'来源订单复核');await click('确认复核');await until(()=>button('确认出库'),'来源订单出库');await click('确认出库')
 await until(()=>document.querySelector('main').textContent.includes('履约完成'),'来源订单完成反馈')
 const dialog=[...document.querySelectorAll('[role="dialog"]')].find(x=>shown(x)&&x.textContent.includes('仓储作业处理'));await click('关闭',dialog)
}
await navigate('/oms/channels','渠道接入');await click('新增店铺')
await until(()=>button('下一步'),'平台选择向导')
await click('下一步');await click('开始授权');await click('同意授权')
await until(()=>button('完成接入'),'平台返回授权身份')
await click('完成接入')
const shop=JSON.parse(localStorage.getItem('supply-chain-frontend-demo:v1')).tables['oms/shop']
 .find(x=>x.platform==='taobao'&&x.code!=='SHOP-1')
assert.ok(shop,'已创建授权店铺')
assert.equal(shop.connection,'connected')
await navigate('/oms/sync?shopId='+shop.id,'订单同步');await click('同步订单',document.querySelector('main'))
await until(()=>[...document.querySelectorAll('.el-drawer__body')].some(x=>x.textContent.includes('未匹配有效映射')),'同步批次结果')
const syncDrawer=[...document.querySelectorAll('[role="dialog"]')].find(x=>x.textContent.includes('同步批次结果'))
assert.ok(text(syncDrawer).includes('新增2'));assert.ok(text(syncDrawer).includes('失败1'))
await click('查看订单',syncDrawer);await until(()=>header()==='订单详情','来源订单详情');assert.ok(document.querySelector('main').textContent.includes('淘宝'));await click('审核',document.querySelector('main'))
await until(()=>button('分配仓库',document.querySelector('main')),'平台订单审核');await processCurrentOrder()
// ERP已审核订单从接入页面复用原销售单后执行相同履约链。
await navigate('/oms/sync?tab=erp','订单同步');await until(()=>document.querySelector('main').textContent.includes('仅看可接入'),'ERP接入页面')
const eligible=[...document.querySelectorAll('.el-table__body tbody tr')].find(x=>x.textContent.includes('可接入'))
assert.ok(eligible,'应有可接入ERP销售单');await click('接入OMS',eligible)
await until(()=>document.querySelector('.el-drawer__body')?.textContent.includes('待履约池'),'ERP接入批次')
const erpDrawer=[...document.querySelectorAll('[role="dialog"]')].find(x=>x.textContent.includes('同步批次结果'))
await click('查看订单',erpDrawer);await until(()=>header()==='订单详情','ERP来源详情');assert.ok(!button('审核',document.querySelector('main')))
await processCurrentOrder()
// 独立应用通过统一工作台的全局入口打开。
const aiEntry=document.querySelector('[aria-label="AI智能体分析"]')
assert.equal(aiEntry.title,'在新窗口打开')
await navigate('/erp/planning/forecast','采购预测')
await click('生成采购预测',document.querySelector('main'))
await until(()=>dialog('生成采购预测'),'生成预测表单')
await click('发起预测',dialog('生成采购预测'))
await until(()=>text(document.querySelector('main')).includes('已生成1份报告'),'本地采购预测报告')
await navigate('/erp/planning/request','采购申请')
await click('新建采购申请');await until(()=>button('保存草稿'),'创建采购申请')
const purpose=button('保存草稿').closest('[role="dialog"]').querySelector('textarea')
assert.ok(purpose);purpose.value='周转备货';purpose.dispatchEvent(new window.Event('input',{bubbles:true}))
await click('保存草稿');await until(()=>button('提交 OA'),'申请详情')
await click('提交 OA');await until(()=>button('录入节点结果'),'进入采购申请审批')
const planningData=JSON.parse(localStorage.getItem('supply-chain-frontend-demo:v1')).tables
assert.equal(planningData['plan/request'][0].state,'审批中')
assert.equal(planningData['plan/report'].length,1)
const pages=JSON.parse(await fs.readFile(path.join(root,'docs/pages.json'),'utf8'))
for(const page of pages.filter(p=>p.module!=='SETTINGS')){await navigate(page.path,page.title);await tick();assert.ok(!document.querySelector('.el-result__title')?.textContent.includes('无法显示'),page.path)}
assert.doesNotMatch(document.body.textContent,/演示|Mock|虚构/)
assert.deepEqual(requests,[])
assert.deepEqual(errors,[])
console.log('通过：统一菜单与跨业务页签、部门勾选菜单、用户继承与访问控制、开放平台账号、OMS/WMS 履约、渠道接入和采购申请。')
await fs.mkdir(path.join(root,'docs/evidence'),{recursive:true})
await fs.writeFile(path.join(root,'docs/evidence/ui-dom-check.json'),JSON.stringify({
  checkedAt:new Date().toISOString(),environment:'happy-dom，非浏览器视觉验收',
  checks:['统一业务菜单与页签','部门与用户权限','采购申请与独立智能体入口','OMS/WMS 履约','渠道接入及 To C/To B 接单'],
  pages:pages.map(p=>p.path),errors
},null,2))
