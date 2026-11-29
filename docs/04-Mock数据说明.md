# 04 Mock数据说明

所有预置客户、供应商、联系人、商品与单据为人工构造，无真实业务数据。页面不显示实现方式标签；README准确说明本地前端性质。

## 数据入口

| 文件 | 职责 |
| --- | --- |
| `src/mock/seed.ts` | 原ERP/WMS表、库存期初及核心单据；调用OMS初始化 |
| `src/mock/presentation.ts` | 虚构名称、年月单号、旧版本文本迁移 |
| `src/mock/oms.ts` | 12笔OMS订单/初始异常，订单与任务状态规则、可用库存 |
| `src/mock/engine.ts` | 本地接口分发、通用CRUD、库存业务、存储读写及事务式提交 |
| `src/config/axios/index.ts` | API形状的本地适配，不是发起HTTP请求 |
| `src/services/oms.ts` | 将订单和商品、客户、ERP单、WMS任务拼成页面视图与统计 |
| `src/services/overview.ts` | 全平台总览现有ERP/WMS指标计算 |

## 核心对象

`Database={version:2, sequence, tables}`；新增对象ID由sequence递增。tables主要包括：

- ERP：`erp/product`、`erp/product-category`、`erp/product-unit`、`erp/supplier`、`erp/customer`、`erp/warehouse`、`erp/account`、`erp/purchase-order`、`erp/purchase-in`、`erp/sale-order`。
- WMS：`wms/item`（含skus）、`wms/item-brand`、`wms/inventory`、`wms/inventory-history`、`wms/receipt-order`、`wms/shipment-order`、`wms/movement-order`、`wms/check-order`。仓库、分类、往来企业及ERP库存通过引擎映射共享数据；不是两份独立库存。
- OMS：`oms/order`（items、status、erpOrderId、taskId、warehouseId、dueTime、history）及`oms/exception`（orderId、type、status、note、result、resolution、时间）。

初始16个商品、3个仓库、3个客户、4个供应商；12笔OMS订单。原ERP销售12笔，初始化OMS还生成两笔关联销售单，并把原销售单2002及任务5002关联OMS8004；审核其他OMS订单会继续增加ERP销售单。

## 可复现数据（恢复初始数据后）

单号中的YYYYMM来自初始化时本机年月，2026年11月为202611；按末尾编号或ID查找更稳定。业务日期不是固定企业历史事实。

| ID/订单号 | 业务数据 | 初始状态及用途 |
| --- | --- | --- |
| 8001 / `OMS-YYYYMM-001` | 客户101，SKU-001保温杯5件，单价20元 | 待审核；可从审核到华东仓出库完整走通 |
| 8003 / `OMS-YYYYMM-003` | 客户103，SKU-003便携雨伞5000件 | 缺货异常；各仓都不够，验证恢复拒绝及取消 |
| 8004 / `OMS-YYYYMM-004` | 客户102；SKU-002收纳盒8件、SKU-004帆布袋6件；华东中心仓ID1 | 履约中，ERP销售ID2002、WMS出库ID5002；截止时间初始化时已过1小时，用于超时/拦截 |

另外8002为待履约SKU-002三件，适合分配后报告差异、作废原任务、改华南仓再出库。

库存初始按固定公式生成，SKU1/仓1为48件，SKU2/仓1为59件；8004初始占用仓1 SKU2八件及SKU4六件，不重复扣实物库存。OMS库存检查会扣除其他活动任务的占用。

## 状态持久化和重置

- localStorage键：`supply-chain-frontend-demo:v1`。键名沿用历史版本，内部Database.version当前为2。
- 内存读取、业务操作后提交整份JSON；刷新/重新进入同一站点恢复。内存层与提交保持同步；存储写入失败不提交此次内存修改。
- 旧版名称迁移保留数量/ID；已有ERP/WMS且尚无OMS时补充OMS表。缺少旧任务5002时8004改为待履约并生成销售单，不重置旧库存。修改过旧数据会导致流程初始状态与上表不同，验收先重置。
- 导航标签页和最后位置存于sessionStorage，与业务数据分开；刷新保留、不同工作台隔离。
- 重置：顶部使用帮助→恢复初始数据→确认。该操作重建全部三个模块的数据，不只是OMS。单号日期以重置时日期计算。
- 浏览器清理站点数据、隐私模式关闭、改变地址/端口/浏览器会丢失或隔离状态；不同设备/用户不共享。多个标签页不提供即时同步，验收优先只开一个业务标签。

## 数据和模型限制

- 一产品一SKU，产品/SKU同ID；多规格商品暂未支持。
- 一订单单仓、不拆单、不部分发货；价格简单汇总，无优惠税费模型。
- OMS任务级占用只是本地计算；原非OMS出库草稿不预占，执行时仍受其他OMS占用保护。
- 差异事件不修改实物库存；盘点调整与差异记录没有完整纠偏审批联系。
- 取消OMS关联ERP单以status10（未审核）和omsCancelled标记/备注呈现，原ERP页面没有单独“已取消”状态列，且禁止再次从ERP操作该关联单。
- 异常为订单级关闭，不提供独立工单审批。超时继续不改截止时间。
- 系统不包含真实渠道、客户账户、员工登录、密钥或服务端数据库。

## 多渠道数据扩展

- `src/mock/channels.ts`新增渠道/来源初始化及同步、重试、ERP接入；`src/mock/order-origin.ts`定义来源/支付/审核字典及履约前来源校验。`src/services/channels.ts`提供页面数据关联。
- 保留Database.version=2及原localStorage键；兼容初始化补充四张新表，旧订单只补`sourceType=manual`、`sourceBusinessNo`、`paymentStatus=not_applicable`和审核字段，不删除原数据或改原数量。历史来源不明的订单不虚构为已拉取平台单。
- 初始店铺9101淘宝、9102京东、9103抖音电商、9104拼多多，均已接入启用；每店5条独立来源单。所有外部连接/订单同步都是本地模拟，没有外部账号或OAuth。
- 店铺9101编号SHOP-1，来源单`TB-SHOP-1-001`（SKU-001保温杯1件20元）适合完整履约；`TB-SHOP-1-003`未支付；`TB-SHOP-1-004`已取消；`TB-SHOP-1-005`未知SKU用于失败重试。其他平台相同结构但SKU、数量、金额及收货信息轮换。
- 新增店铺也产生自己的5条独立来源记录，但未确认接入前不允许同步。初始来源单不自动写入OMS，原12笔OMS订单保持。
- 默认规则只接收已支付且正常来源单；可配置接收待支付/已取消记录，但状态保护不变。每次同步都有批次详情，逐单失败不影响同批其他有效单。
- 新增/更新/跳过/失败为同步结果；`paymentStatus`、`reviewStatus`、履约`status`、WMS阶段是独立字段。来源版本及内容指纹用于更新和去重，不把版本变化等同新增订单。
- `oms/source-map`平台唯一键包含平台/店铺编号/平台单号，ERP映射使用原销售单ID；平台审核生成ERP一次，ERP接入直接复用原单。
- 所有配置、独立来源池修改、映射、日志及OMS/WMS操作都持久化至原localStorage；周期没有自动执行能力，不存在浏览器关闭后同步。
- 来源维护用于前端复现实例的支付/取消/地址和SKU变化。已审核商品金额变更记录失败，需要人工核对；不做商业级改单、售后或订单版本冲突解决。
