import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { dispatch, resetDatabase, snapshot } from '../src/mock/engine.ts'
import { makeSeed, STORAGE_KEY, type Row } from '../src/mock/seed.ts'

beforeEach(resetDatabase)
const call = (url: string, data: Row = {}, params: Row = {}) => dispatch({ url, data, params })
const data = (name: string) => snapshot().tables[name]
const lookup = (name: string, id: number) => call('/'+name+'/get', {}, { id })
const createSku = (skuCode = 'TEST-MD-001') => call('/erp/product/create', {
  name:'仓储测试杯', skuCode, categoryId:1, unitId:1, standard:'500 ml', barCode:'ERP-001', status:0, salePrice:24
})
const manualOrder = (skuId: number) => call('/oms/order/create',
  { customerId:101, channel:'直营网店', items:[{ skuId, quantity:2, price:24 }] })

test('ERP 创建统一 SKU，OMS 和 WMS 使用同一 ID，跨工作台编辑仅变更各自字段', async () => {
  const id = await createSku()
  const order = await manualOrder(id)
  assert.equal(order.items[0].skuId, id)
  await call('/wms/item/update', { id, warehouseBarcode:'WMS-CUP', packaging:'12件/箱', length:17 })
  await call('/erp/product/update', { id, name:'改名后的仓储杯', standard:'新版规格' })
  const wms = await lookup('wms/item', id)
  assert.equal(wms.name, '改名后的仓储杯')
  assert.equal(wms.skus[0].id, id)
  assert.equal(wms.skus[0].code, 'TEST-MD-001')
  assert.equal(wms.skus[0].barCode, 'WMS-CUP')
  assert.equal(wms.skus[0].packaging, '12件/箱')
  assert.equal((await lookup('erp/product', id)).barCode, 'ERP-001')
  await assert.rejects(call('/wms/item/update',{id,name:'覆盖主档'}), /ERP/)
  await assert.rejects(call('/wms/item/create',{name:'独立 SKU'}), /ERP/)
  await assert.rejects(call('/wms/item/delete',{}, {id}), /ERP/)
  await assert.rejects(call('/wms/item-category/update',{id:1,name:'覆盖分类'}), /仅可查询/)
  assert.equal(data('oms/order').find(x=>x.id===order.id)?.items[0].skuSnapshot.name,'仓储测试杯')
  await call('/oms/order/review',{}, {id:order.id})
  const erp = data('erp/sale-order').find(x=>x.omsOrderId===order.id)!
  assert.equal((await lookup('erp/sale-order',erp.id)).items[0].productName,'仓储测试杯')
  assert.equal(erp.items[0].skuSnapshot.standard,'500 ml')
})

test('统一 SKU 唯一、关键字段锁定，SKU 停用及删除保护保持历史和库存', async () => {
  const id = await createSku()
  await assert.rejects(createSku(' test-md-001 '), /已存在/)
  const order = await manualOrder(id)
  await assert.rejects(call('/erp/product/update',{id,skuCode:'BREAK-REF'}),/不能修改/)
  await assert.rejects(call('/erp/product/update',{id,unitId:2}),/不能修改/)
  await assert.rejects(call('/erp/product/delete',{}, {id}),/不能删除/)
  await call('/erp/product/update',{id,status:1})
  assert.equal((await lookup('wms/item',id)).status,1)
  assert.equal((await call('/erp/product/simple-list')).some((x:Row)=>x.id===id),false)
  await assert.rejects(manualOrder(id),/停用/)
  await assert.rejects(call('/oms/order/review',{}, {id:order.id}),/停用/)
  await assert.rejects(manualOrder(99999999),/不存在/)
  const initial = data('wms/inventory')
  await call('/erp/product/update',{id:1,status:1})
  assert.deepEqual(data('wms/inventory'), initial)
  await call('/oms/order/allocate',{warehouseId:1},{id:8002})
  assert.ok(data('wms/shipment-order').some(x=>x.omsOrderId===8002))
})

test('OMS 命名空间隔离，映射缺失待处理，修复后重试并保留已接单 SKU', async () => {
  const id = await createSku()
  const externalSkuId = 'CHANNEL-SKU-UNMAPPED'
  const map = (shopId:number, skuId:number, ext=externalSkuId) =>
    call('/oms/channel/sku-mapping-save',{ shopId, externalSkuId:ext, skuId })
  await assert.rejects(map(9101,99999999),/不存在/)
  await map(9102,2)
  const first = await call('/oms/channel/sync',{}, {id:9101})
  assert.equal(first.failed,1)
  assert.match(first.details.find((x:Row)=>x.status==='failed').reason,/待处理/)
  const mapping = await map(9101,id)
  await map(9101,id,'SECOND-EXTERNAL-ID')
  await assert.rejects(map(9101,2),/已有映射/)
  const retry=await call('/oms/channel/retry',{}, {id:first.id})
  const source=data('oms/platform-order').find(x=>x.id===retry.details[0].sourceOrderId)!
  const orderId=retry.details[0].omsOrderId
  assert.equal(data('oms/order').find(x=>x.id===orderId)?.items[0].skuId,id)
  await call('/oms/channel/sku-mapping-save',{...mapping,skuId:2},{id:mapping.id})
  await call('/oms/channel/source-update',{...source,address:{...source.address,detail:'新配送位置'}},{id:source.id})
  const res=await call('/oms/channel/sync',{}, {id:9101})
  assert.equal(res.updated,1)
  assert.equal(data('oms/order').find(x=>x.id===orderId)?.items[0].skuId,id)
  assert.equal((await call('/oms/channel/sync',{}, {id:9101})).created,0)
})

test('仓库和货位各有稳定 ID，跨仓同号可独立使用，存在引用时禁止删除', async () => {
  const a = await call('/wms/warehouse/create',{ code:'TEST-A',name:'测试仓 A' })
  const b = await call('/wms/warehouse/create',{ code:'TEST-B',name:'测试仓 B' })
  assert.equal((await lookup('erp/warehouse',a)).name,'测试仓 A')
  await assert.rejects(call('/erp/warehouse/update',{id:a,name:'覆盖仓库'}),/仅可查询/)
  await call('/wms/location/create',{ warehouseId:a,code:'A-01',name:'A 仓拣货位' })
  await call('/wms/location/create',{ warehouseId:b,code:'A-01',name:'B 仓拣货位' })
  const [first]=await call('/wms/location/list',{}, {warehouseId:a})
  const [second]=await call('/wms/location/list',{}, {warehouseId:b})
  assert.notEqual(first.id,second.id)
  await assert.rejects(call('/wms/location/create',{ warehouseId:a,code:'a-01',name:'重复' }),/不能重复/)
  await assert.rejects(call('/wms/location/update',{ warehouseId:b,code:'A-01',name:'跨仓编辑' },{id:first.id}),/不属于/)
  await assert.rejects(call('/wms/warehouse/delete',{}, {id:a}),/不能删除/)
  const scenario=(await call('/oms/fulfillment/prepare-case',{key:'A3'})).orderId
  assert.ok(scenario)
  const testBin=data('wms/bin-stock').find(x=>x.warehouseId===1)!
  await assert.rejects(call('/wms/location/delete',{}, {id:testBin.locationId,warehouseId:1}),/不能删除/)
})

test('仓级库存禁止通用 CRUD，收货驱动共享库存和关联流水', async () => {
  const stock=data('wms/inventory').find(x=>x.warehouseId===1&&x.skuId===1)!
  const other=data('wms/inventory').find(x=>x.warehouseId===2&&x.skuId===1)!
  for(const url of ['/wms/inventory/update','/wms/inventory-history/create','/erp/stock/update','/wms/bin-stock/create']){
    await assert.rejects(call(url,{ id:stock.id,quantity:999 }),/通过仓储业务单据/)
  }
  await assert.rejects(call('/wms/receipt-order/create',{warehouseId:1,details:[{skuId:999999,quantity:1}]}),/不存在/)
  await assert.rejects(call('/wms/receipt-order/create',{warehouseId:1,details:[{skuId:1,itemId:2,quantity:1}]}),/不一致/)
  await assert.rejects(call('/wms/receipt-order/create',{warehouseId:1,details:[{skuId:1,warehouseId:2,quantity:1}]}),/不一致/)
  await call('/wms/receipt-order/complete',{}, {id:4010})
  const erp=await lookup('erp/stock',stock.id), wms=await lookup('wms/inventory',stock.id)
  assert.equal(wms.physical,stock.quantity+12)
  assert.equal(erp.available,wms.available)
  assert.equal((await lookup('wms/inventory',other.id)).physical,other.quantity)
  const ledger=data('wms/inventory-history').find(x=>x.orderId===4010)
  assert.equal(ledger?.skuId,1)
  assert.equal(ledger?.warehouseId,1)
  assert.equal(ledger?.quantity,12)
  assert.equal(ledger?.sourceDocumentType,'wms/receipt-order')
  assert.equal((await lookup('wms/receipt-order',4010)).erpPurchaseOrderId,1001)
  await assert.rejects(call('/wms/receipt-order/complete',{}, {id:4010}),/不.*重复/)
})

test('场景 SKU 被其他业务使用时，阻止重置破坏引用', async () => {
  const id=(await call('/oms/fulfillment/prepare-case',{key:'A6'})).orderId
  const skuId=data('oms/order').find(x=>x.id===id)!.items[0].skuId
  await call('/oms/channel/sku-mapping-save',{shopId:9101,externalSkuId:'CONSUMED-SCENARIO-SKU',skuId})
  const before=snapshot()
  await assert.rejects(call('/oms/fulfillment/reset-case',{key:'A6'}),/其他业务/)
  assert.deepEqual(snapshot(),before)
})

test('v2 旧缓存按可靠 ID 迁移，原始异常引用与历史记录保留，刷新迁移幂等', async () => {
  const previous=makeSeed()
  delete previous.tables['oms/sku-mapping']
  const fixture=previous.tables['wms/item'][0]
  fixture.skus[0].barCode='LEGACY-WMS-BARCODE'
  previous.tables['wms/item'][1].skus[0].code='SKU-001'
  previous.tables['wms/item'].push({ id:987777, name:'未知旧商品', skus:[{id:987777,code:'RAW-SKU'}] })
  previous.tables['oms/order'][0].items.push({skuId:987777,quantity:2,price:1})
  previous.tables['wms/bin-stock']=[{warehouseId:1,skuId:1,bin:'LEGACY-001',quantity:5}]
  const oldSequence=previous.sequence
  const cache=new Map([[STORAGE_KEY,JSON.stringify(previous)]])
  const restored=Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:(key:string)=>cache.get(key)??null,setItem:(key:string,value:string)=>cache.set(key,value)
  }})
  try {
    const migrated = (await import('../src/mock/engine.ts?master-data-migration')).snapshot()
    assert.equal(migrated.version,3)
    assert.equal(migrated.tables['erp/product'][0].id,1)
    assert.match(migrated.tables['erp/product'][0].masterDataIssue,/冲突/)
    assert.equal(migrated.tables['wms/item'][0].warehouseBarcode,'LEGACY-WMS-BARCODE')
    assert.equal(migrated.tables['master-data/legacy-item'][0].id,987777)
    const orphan=migrated.tables['oms/order'][0].items[1]
    assert.equal(orphan.skuId,987777)
    assert.match(orphan.referenceIssue,/待修复/)
    const locationId=migrated.tables['wms/bin-stock'][0].locationId
    assert.ok(locationId>=oldSequence)
    assert.equal(migrated.tables['oms/sku-mapping'].some(x=>x.externalSkuId==='SKU-001'),false)
    assert.deepEqual((await import('../src/mock/engine.ts?master-data-reload')).snapshot(),migrated)
  } finally {
    if(restored)Object.defineProperty(globalThis,'localStorage',restored)
    else Reflect.deleteProperty(globalThis,'localStorage')
  }
})
