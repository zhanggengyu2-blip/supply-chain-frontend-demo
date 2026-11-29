import type {Database,Row} from './seed.ts'
import {inventoryBuckets} from './fulfillment-stock.ts'
import {rows,policyFor,plus,localDay,dayMs,outstanding} from './replenishment-data.ts'

const round=(n:number)=>Math.round(n*1000000)/1000000
const days=(a:string,b:string)=>Math.round((Date.parse(b)-Date.parse(a))/dayMs)
const sum=(list:number[])=>list.reduce((a,b)=>a+b,0)
function validSale(o:Row) {
  return ['approved','fulfilling','exception','completed'].includes(o.status)
    && (o.sourceType!=='platform' || o.paymentStatus==='paid')
}
const change=(now:number,previous:number)=>previous?(now-previous)/previous:null
function lastYear(day:string) {
  const year=Number(day.slice(0,4))-1, candidate=year+day.slice(4)
  return plus(candidate,0)===candidate?candidate:year+'-02-28'
}
export function salesHistory(db:Database,skuId:number,warehouseId:number,cut:string) {
  const archive=rows(db,'plan/archive').find(r=>r.skuId===skuId&&r.warehouseId===warehouseId)
  const orders=rows(db,'oms/order').filter(o=>validSale(o)&&o.items.some((i:Row)=>i.skuId===skuId))
  const facts=orders.filter(o=>o.warehouseId===warehouseId).map(o=>({date:localDay(o.createTime),
    qty:sum(o.items.filter((l:Row)=>l.skuId===skuId).map((l:Row)=>Number(l.quantity)))}))
  function period(from:string,to:string) {
    let qty=sum(facts.filter(x=>x.date>=from&&x.date<=to).map(x=>x.qty))
    for(const band of archive?.bands||[]){
      const start=from>band.from?from:band.from, end=to<band.to?to:band.to
      if(start<=end)qty+=(days(start,end)+1)*band.perDay
    }
    return {from,to,qty}
  }
  const periods=[0,1,2].map(i=>period(plus(cut,-29-i*30),plus(cut,-i*30)))
  const priorEnd=plus(cut.slice(0,7)+'-01',-1)
  const yearly=period(plus(lastYear(cut),-29),lastYear(cut))
  // 显式历史覆盖起点；首次分配的新商品从真实可观测首日开始。
  const start=archive?.start??facts.map(x=>x.date).sort()[0]
  const complete=Boolean(start&&start<=periods[2].from)
  const forecast=complete?round(periods[0].qty*0.5+periods[1].qty*0.3+periods[2].qty*0.2):null
  return {periods,weekly:period(plus(cut,-6),cut),month:period(priorEnd.slice(0,7)+'-01',priorEnd),yearly,
    yoy:start&&start<=yearly.from?change(periods[0].qty,yearly.qty):null,
    mom:start&&start<=periods[1].from?change(periods[0].qty,periods[1].qty):null,
    forecast, daily:forecast===null?null:forecast/30,unassigned:orders.filter(o=>!o.warehouseId).length}
}
export function purchaseSupply(db:Database,skuId:number,warehouseId?:number) {
  const supply:Row[]=[]
  for(const po of rows(db,'erp/purchase-order').filter(p=>p.status===20)){
    for(const line of po.items.filter((l:Row)=>l.productId===skuId)){
      const batches:Row[]=line.batches||[]
      for(const b of batches.filter(b=>(warehouseId===undefined||b.warehouseId===warehouseId)&&outstanding(b)>0))
        supply.push({poId:po.id,poNo:po.no,lineId:line.id,batchId:b.id,quantity:outstanding(b),date:b.latest,warehouseId:b.warehouseId})
      const unassigned=line.count-(line.inCount||0)-sum(batches.map(b=>b.quantity-b.received))
      if(unassigned>0)supply.push({poId:po.id,poNo:po.no,lineId:line.id,quantity:unassigned,date:'',warehouseId:null})
    }
  }
  return supply
}
export function projectStock(start:string,available:number,daily:number,supply:Row[],length=30,customerDemand:Record<string,number>={}){
  let balance=available
  return Array.from({length},(_,index)=>{
    const date=plus(start,index), opening=balance
    const incoming=sum(supply.filter(x=>x.warehouseId!=null&&x.date===date).map(x=>x.quantity))
    const committed=customerDemand[date]||0, demand=round(daily+committed)
    balance=round(Math.max(0,opening+incoming-demand))
    return {date,opening,incoming,demand,committed,closing:balance,short:round(Math.max(0,demand-opening-incoming))}
  })
}
export function analyze(db:Database,skuId:number,warehouseId:number,cut=localDay()){
  const sales=salesHistory(db,skuId,warehouseId,cut), policy=policyFor(db,skuId)
  const stock=inventoryBuckets(db,warehouseId,skuId), supply=purchaseSupply(db,skuId,warehouseId)
  const {daily}=sales, start=plus(cut,1), horizon=policy.lead+policy.buffer+policy.review
  const customerDemand:Record<string,number>={}
  for(const o of rows(db,'oms/order')){
    if(!validSale(o)||o.warehouseId!==warehouseId||o.status==='completed'||o.wmsShippedAt)continue
    const task=rows(db,'wms/shipment-order').find(t=>t.id===o.taskId&&t.omsOrderId===o.id)
    if(task?.status===4)continue
    const requested=sum(o.items.filter((i:Row)=>i.skuId===skuId).map((i:Row)=>Number(i.quantity)))
    let allocated=0
    if(task?.status===0){
      const goods=task.work?[...task.work.reserved,...task.work.picked]:task.details
      allocated=sum(goods.filter((g:Row)=>g.skuId===skuId).map((g:Row)=>g.quantity))
    }
    const date=o.promiseAt?localDay(o.promiseAt):start
    const dueDate=date<start?start:date
    customerDemand[dueDate]=(customerDemand[dueDate]||0)+Math.max(0,requested-allocated)
  }
  const onOrder=sum(Object.entries(customerDemand).filter(([date])=>date<=plus(cut,horizon)).map(([,q])=>q))
  const projection=daily===null?[]:projectStock(start,stock.available,daily,supply,Math.max(30,policy.lead+policy.review),customerDemand)
  const series=projection.slice(0,30), first=projection.find(x=>x.short>0)?.date
  const firstShort=series.find(x=>x.short>0)?.date
  const late=!!first&&first<plus(cut,policy.lead)
  const checkLate=!late&&!!first&&first<plus(cut,policy.lead+policy.review)
  const due=sum(supply.filter(b=>b.warehouseId===warehouseId&&b.date>=start&&b.date<=plus(cut,horizon)).map(x=>x.quantity))
  const safety=daily===null?null:round(daily*policy.buffer), leadDemand=daily===null?null:round(daily*policy.lead)
  const rop=daily===null?null:round(safety!+leadDemand!)
  const target=daily===null?null:policy.strategy==='reorder'?policy.target:Math.ceil(daily*horizon)
  const position=stock.available+due-onOrder
  const gap=target===null?null:Math.max(0,target-position)
  const surplus=target===null?null:Math.max(0,stock.available-target-onOrder)
  let net=gap
  if(policy.strategy==='demand')net=Math.max(0,-position)
  if(policy.strategy==='reorder'&&rop!==null&&position>rop&&!late)net=0
  if(policy.strategy==='fixed'&&rop!==null)net=position<=rop||late?policy.fixed:0
  const quantity=net===null?null:net>0?Math.ceil(Math.max(net,policy.moq)/policy.multiple)*policy.multiple:0
  const risks:string[]=[]
  if(daily===null)risks.push('历史不足')
  else {
    if(firstShort)risks.push('预计缺货')
    if(late)risks.push('补货偏晚')
    if(checkLate)risks.push('提前检查采购')
    if(!firstShort&&stock.available<safety!)risks.push('安全库存不足')
    if(stock.available>0&&sales.periods[0].qty===0)risks.push('滞销观察')
    if(surplus!>0&&(sales.mom!==null&&sales.mom<0||daily===0))risks.push('积压风险')
  }
  if(supply.some(b=>!b.date||b.date<start))risks.push('交期待确认')
  return {skuId,warehouseId,skuName:rows(db,'erp/product').find(p=>p.id===skuId)?.name,skuCode:rows(db,'erp/product').find(p=>p.id===skuId)?.skuCode,
    warehouseName:rows(db,'erp/warehouse').find(w=>w.id===warehouseId)?.name,cut,start,end:plus(cut,30),sales,stock,supply,policy,
    series,firstShort,late,risks,safety,leadDemand,rop,target,gap,surplus,quantity,net,due,onOrder,position,daysCover:daily?stock.available/daily:null}
}
export function transfers(db:Database,skuId:number,warehouseId:number,cut:string) {
  const all=rows(db,'erp/warehouse').map(w=>analyze(db,skuId,w.id,cut))
  let remaining=all.find(a=>a.warehouseId===warehouseId)?.gap??0
  return all.map(a=>{
    const candidate=a.warehouseId===warehouseId?0:Math.min(remaining,a.surplus??0)
    remaining-=candidate
    return {warehouseId:a.warehouseId,name:a.warehouseName,available:a.stock.available,daily:a.sales.daily,target:a.target,
      gap:a.gap,surplus:a.surplus,candidate}
  })
}

export type Lot={no:string,warehouseId:number,date:string|null,quantity:number,cost:number|null}
export function lotLedger(db:Database,skuId:number) {
  const lots:Lot[]=[], transit=new Map<number,Lot[]>()
  const events=rows(db,'wms/inventory-history').filter(e=>e.skuId===skuId).sort((a,b)=>a.createTime-b.createTime||a.id-b.id)
  function take(pool:Lot[],quantity:number){
    const taken:Lot[]=[]
    for(const lot of pool.filter(l=>l.quantity>0).sort((a,b)=>(a.date||'').localeCompare(b.date||''))){
      if(quantity<=0)break
      const q=Math.min(lot.quantity,quantity)
      taken.push({...lot,quantity:q});lot.quantity-=q;quantity-=q
    }
    return taken
  }
  for(const e of events){
    if(e.quantity<0){
      const removed=take(lots.filter(l=>l.warehouseId===e.warehouseId),-e.quantity)
      if(e.orderType===3)transit.set(e.orderId,[...(transit.get(e.orderId)||[]),...removed])
    }else if(e.quantity>0){
      const moved=e.orderType===3?take(transit.get(e.orderId)||[],e.quantity):[]
      lots.push(...moved.map(l=>({...l,warehouseId:e.warehouseId})))
      const q=e.quantity-sum(moved.map(l=>l.quantity))
      if(q>0)lots.push({no:e.orderNo,warehouseId:e.warehouseId,date:e.orderType===1?localDay(e.createTime):null,
        quantity:q,cost:e.orderType===1&&Number(e.price)>0?Number(e.price):null})
    }
  }
  return lots.filter(l=>l.quantity>0)
}
export function aging(db:Database,skuId:number,warehouseId:number,cut=localDay()){
  const lots=lotLedger(db,skuId).filter(l=>l.warehouseId===warehouseId)
  const physical=inventoryBuckets(db,warehouseId,skuId).physical
  const complete=Math.abs(physical-sum(lots.map(l=>l.quantity)))<1e-7
  const detail=lots.map(l=>({...l,age:l.date===null?null:Math.max(0,days(l.date,cut))}))
  const known=complete&&physical>0&&detail.every(l=>l.age!==null)
  const bands=['0–30天','31–60天','61–90天','91–180天','181天以上','日期未知'].map((label,i)=>{
    const part=detail.filter(l=>(l.age===null?5:l.age<=30?0:l.age<=60?1:l.age<=90?2:l.age<=180?3:4)===i)
    return {label,quantity:sum(part.map(l=>l.quantity)),amount:complete&&part.every(l=>l.cost!==null)?sum(part.map(l=>l.quantity*l.cost!)):null}
  })
  return {lots:detail,complete,bands,average:known?sum(detail.map(l=>l.quantity*l.age!))/physical:null,
    max:known?Math.max(...detail.map(l=>l.age!)):null,amount:complete&&detail.every(l=>l.cost!==null)?sum(detail.map(l=>l.quantity*l.cost!)):null}
}

