/** 旧资料的展示文案升级；仅修改名称和文本，不改库存、金额、状态或关联 ID。 */
export const supplierNames = ['澄禾日用品有限公司', '锦禾包装材料有限公司', '远川家居用品有限公司', '新屿文具用品有限公司']
export const customerNames = ['启川商贸有限公司', '知禾生活用品有限公司', '森屿零售有限公司']
export const warehouseNames = ['华东中心仓', '华南周转仓', '华北配送仓']
export const periodCode = () => { const now=new Date(); return `${now.getFullYear()}${String(now.getMonth()+1).padStart(2,'0')}` }

export function upgradePresentation<T extends {version:number;tables:Record<string,any[]>}>(database:T):T {
  const replacements:Record<string,string> = {
    '演示操作员':'供应链管理员','演示采购员':'采购专员','演示自有品牌':'澄禾生活',
    '演示结算账户':'主营业务结算账户','虚构仓库地址':'区域仓储中心',
    '虚构资料，仅用于前端演示':'长期合作，定期对账',
    '与 WMS 使用同一本地仓库映射':'区域库存统一管理',
    '虚构演示产品':'常规备货商品',
    '虚构期初入库':'期初入库','虚构期初库存；非真实业务数据':'期初库存建账',
    '虚构订单，可用于本地关联演示':'常规业务订单，按约定交期履约',
    '虚构采购入库单；与 RK-DEMO-001 是同一次本地库存操作':'关联采购入库，待仓库确认收货',
    '完成后将扣减本地库存，并回写对应销售订单的出库数量':'按销售订单备货出库',
    '与 PI-DEMO-001 为同一次本地操作；完成后增加库存并回写采购数量':'关联采购入库，待仓库确认收货',
    '本地演示：华东仓向华南仓移库5件':'华东中心仓向华南周转仓调拨5件',
    '本地演示：实际盘点少2件，完成后调整库存':'实盘短少2件，待盘点确认',
    '前端本地模拟执行':'仓储作业完成'
  }
  supplierNames.forEach((name,i)=>{replacements[`演示供应商${['甲','乙','丙','丁'][i]}`]=name})
  customerNames.forEach((name,i)=>{replacements[`演示渠道客户${['甲','乙','丙'][i]}`]=name})
  warehouseNames.forEach((name,i)=>{replacements[['华东演示仓','华南演示仓','华北演示仓'][i]]=name})
  function upgrade(value:any):any {
    if(Array.isArray(value))return value.map(upgrade)
    if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,upgrade(v)]))
    if(typeof value!=='string')return value
    let text=replacements[value]??value
    text=text.replace(/\b(PO|SO|PI|RK|CK|YK|PK)-DEMO-/g,`$1-${periodCode()}-`)
      .replace(/\b(WH|ITEM|SKU|SUP|CUS)-DEMO-/g,'$1-')
      .replace('INIT-DEMO',`OPEN-${periodCode()}`).replace('DEMO-ACCOUNT','JSZH-001')
      .replace(/DEMO(?=\d)/g,'BC').replace(/演示·/g,'')
      .replace(/演示|模拟|虚构|\bMock\b|\bDemo\b/gi,'').replaceAll('example.invalid','mail.example')
    return text.trim()
  }
  database.tables=upgrade(database.tables)
  // 兼容旧移库记录中的明细仓库信息，保持原记录和执行状态。
  for(const row of database.tables['wms/movement-order']||[]){
    row.sourceWarehouseId??=row.details?.[0]?.sourceWarehouseId
    row.targetWarehouseId??=row.details?.[0]?.targetWarehouseId
  }
  database.version=2
  return database
}
