# ERP + OMS + WMS 基础功能审计

审计日期：2026-11-22（北京时间）。审计对象为当前工作区 `supply-chain-frontend-demo/` 最新源码，不使用历史 ZIP 替代。审计期间只新增本文，不修改业务代码、测试、既有文档或原购买项目。

判定标准：**纯前端环境内，页面、操作、状态、数量、单据关联与持久化能否构成正确业务流程**。本地授权、本地订单源、本地库存和单据回写均属于本阶段有效实现；没有真实 API、OAuth、数据库或服务器不是缺陷。文中的“接入”“授权”“同步”均指本地业务状态，不代表外部平台真实连接。

## 1. 总体结论

**已有可用的正常履约底座，尚不适合直接冻结全部基础功能。应先修复 4 项已复现 P0，再集中补齐少量与两个目标案例直接有关的 P1。无需重写三个系统，也无需增加任何后端。**

| 模块 | 完整程度判断 | 对后续案例的支持 |
| --- | --- | --- |
| ERP | 主数据、采购/销售建单审核、关联入库、库存和流水已有实际本地逻辑。销售单接入 OMS 能复用原单，正常出库能回写数量；不是只有页面。但主数据删除保护、SKU 唯一性和采购收货数量一致性存在 P0。 | 正常交易背景够用。采购预测尚缺安全库存、供应商交期、预计到货时间、按 SKU 的在途量及建议转采购单入口。 |
| OMS | 平台应用配置、角色区分、店铺授权、独立来源池、同步日志/重试、ERP 接入、人工录单、单仓履约和基础异常已实现。两类来源正常履约已在真实浏览器走通。 | 可作为异常履约案例底座；但异常叠加恢复存在跳过重新作业的 P0。渠道 SKU 配对、审核后改单/取消复合变化的处理不完整。 |
| WMS | 入库、出库、跨仓移库、盘点及共享台账真实可操作。OMS 出库具有阶段、库存占用、一次扣减和旧任务保护。 | 简化仓内履约够用；差异目前主要是文字事件，没有实拣/实复核数量、冻结及完整实物纠偏关系。打包和物流凭证尚缺。 |
| 全平台 | 31 个静态业务页面（ERP 12、WMS 12、OMS 6、设置 1），另有供应链总览及动态订单详情。使用同一业务存储和工作台布局。 | 所有静态页面已实际打开；页面可打开不能等同其全部按钮和异常分支已验收。 |

本次发现的四项 P0：

1. **P0-01：差异叠加拦截后，处理拦截会一并关闭差异，保留“已复核”阶段，允许直接出库。**
2. **P0-02：修改关联 WMS 收货数量后，ERP 采购入库仍按原数量标记已审批，形成 5 件实际入库、12 件入库单的矛盾。**
3. **P0-03：允许两个商品使用同一 SKU 编码，电商同步按第一条编码匹配，可能接成错误商品。**
4. **P0-04：无库存但已被待审核 OMS 订单引用的商品可删除；随后仍能审核，生成引用已删除产品的 ERP 销售单。**

验证概况：生产构建成功；现有 **58/58 单元测试通过**；追加的隔离业务探针复现上述 4 项 P0 和 3 项 P1，另有 4 项正向/保护检查通过。原 DOM 回归脚本在旧版“新增店铺表单”断言处失败，不能宣称整套页面自动回归通过。详见第 6 节。

## 2. 完整功能清单

### 2.1 判定口径与代码阅读入口

| 状态 | 含义 |
| --- | --- |
| 已完成 | 在本文明确的简化范围内，存在页面、有效操作、业务数据更新与本地持久化。 |
| 部分完成 | 有页面/逻辑，但缺少该项关键环节；不是因没有后端而降级。 |
| 缺失 | 当前实际路由、业务模型和处理函数中没有该能力；字典/注释中的同名词不算实现。 |
| 存在缺陷 | 已有功能能够执行，但存在违反业务规则的路径。 |

以下路径相对工程根目录；行号按本次源码。`src/mock/engine.ts` 中：`database/commit`（11、28 行）负责恢复和提交；`raw`（38 行）负责共享视图；`stockMoves`（93 行）负责库存和流水；`complete`（111 行）负责仓储执行及 ERP/OMS 回写；`dispatch`（172 行）负责本地请求分发。

页面清单以 `docs/pages.json`、`src/config/workspaces.ts` 的 `businessPages/workspaces`、`src/router.ts` 为准。所有表格中的“缺失”同时核对了这些路由、`src/mock/seed.ts:8 makeSeed` 的实际表、`engine.dispatch`、`oms.handleOms` 和 `channels.handleChannel`，没有用旧文档或未接入的遗留字典推定功能存在。

### 2.2 公共平台与存储

| 业务模块 | 功能名称 | 当前状态 | 实际实现说明 | 代码路径及关键函数 | 存在的问题 | 优先级 | 建议处理方式 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 公共 | 总览、工作台与动态侧栏 | 已完成 | 总览默认首页；ERP/OMS/WMS/设置使用同一布局和各自菜单。 | `src/App.vue`；`src/config/workspaces.ts:workspaces/workspaceFor`；`src/views/overview/index.vue` | 总览是 ERP/WMS 汇总，非完整跨系统协同中心。 | — | 保留现有结构，不再重做导航。 |
| 公共 | 面包屑、标签页、历史导航 | 已完成 | hash 路由；各工作台隔离标签和最后访问位置。浏览器切换、刷新、前进后退已检查。 | `src/router.ts`；`src/services/workspace-tabs.ts` | 未逐个测试所有标签组合。 | P2 | 保留机制，补少量自动回归。 |
| 公共 | 角色与设置入口 | 已完成 | 商家/服务商前端切换；设置路由和配置操作均有服务商检查。 | `src/router.ts:beforeEach`；`src/mock/open-platform.ts:currentRole/provider/handlePlatform` | 仅体验角色，不是真正安全权限，符合本期边界。 | 不纳入本期 | 不建设后端权限。 |
| 公共 | 本地持久化、兼容升级、重置 | 已完成 | 同一 origin 的 localStorage 整体 JSON；旧数据补字段/表；全量重置入口有确认。 | `engine.ts:11 database/28 commit/32 resetDatabase`；`channels.ts:initializeChannels`；`open-platform.ts:initializePlatformSettings`；`App.vue:reset` | 损坏存储可能恢复种子；无导出备份和多标签同步。 | P2 | 明确单浏览器单业务标签使用范围；可后补备份。 |
| 公共 | 操作原子性与失败反馈 | 已完成 | 克隆状态后验证，成功才提交；写存储失败不会先更新内存。未实现上传明确提示。 | `engine.ts:172 dispatch`；`src/config/axios/index.ts:request`；`src/components/UploadFile.vue` | 没有覆盖所有状态组合；P0 仍能发生在“合法提交了错误逻辑”时。 | P1 | 增补规则回归，不增加基础设施。 |

### 2.3 ERP

| 业务模块 | 功能名称 | 当前状态 | 实际实现说明 | 代码路径及关键函数 | 存在的问题 | 优先级 | 建议处理方式 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 主数据 | 商品管理、ERP/WMS 商品关联 | 存在缺陷 | ERP 商品与 WMS 单规格共用 ID；可建改、启停、筛选及导出。 | `src/views/erp/product/product/{index.vue,ProductForm.vue}:submitForm`；`engine.ts:209/227 dispatch` | ERP 改价格/条码不更新已有 WMS SKU；WMS 编辑反向写 `status:0`；删除可留下引用（P0-04）。 | P0/P1 | 统一字段映射和引用保护，保留一商品一 SKU 模型。 |
| 主数据 | 商品分类 | 已完成 | ERP/WMS 共用分类树，增改删；有子分类/商品引用不能删。 | `src/views/erp/product/category/`；`src/views/wms/md/item/category/`；`engine.ts:40 raw/241 dispatch` | 无需扩展复杂类目体系。 | — | 保留。 |
| 主数据 | 品牌 | 已完成 | WMS 品牌页维护，商品引用不能删；ERP 无独立品牌页。 | `src/views/wms/md/item/brand/`；`engine.ts:243 dispatch` | ERP 商品更新会写默认 `brandId:1`。 | P1 | 纳入主数据映射修正，不新建品牌菜单。 |
| 主数据 | 单位 | 部分完成 | ERP 单位维护与引用删除保护存在。 | `src/views/erp/product/unit/`；`engine.ts:242 dispatch/44 enrich` | WMS/展示映射多处固定“件”，不支持单位换算；不应把“箱”当等价 SKU 计量。 | P1 | 本期统一每 SKU 基本单位，或限制件；不做复杂换算。 |
| 主数据 | SKU 编码 | 存在缺陷 | WMS 维护 SKU 编码，OMS 按此接单。 | `src/views/wms/md/item/ItemForm.vue:77/271 submitForm`；`engine.ts:205/209`；`channels.ts:73 resolveItems` | 只检查商品顶层 code/no 唯一，未检查嵌套 SKU code；已复现错配商品（P0-03）。 | P0 | 全库 SKU 编码唯一、非空；同步遇歧义必须失败。 |
| 主数据 | 客户管理 | 部分完成 | 查询、增改删、导出；WMS 往来企业从客户表派生。 | `src/views/erp/sale/customer/`；`engine.ts:41 raw/240 dispatch/268 mutateMerchant` | 删除仅检查 ERP 单，未覆盖未审核 OMS 的客户引用。 | P0-04 同类风险 | 将 OMS、平台来源、仓储等引用纳入同一保护。 |
| 主数据 | 供应商管理 | 已完成 | 基础资料和启停、单据引用删除限制存在。 | `src/views/erp/purchase/supplier/`；`engine.ts:240 dispatch` | 有备注“月结”等，不等于供应交期或供货能力模型。 | — | 仅补目标案例所需字段。 |
| 主数据 | 仓库管理、多仓 | 部分完成 | ERP/WMS 共用 `erp/warehouse`，三个仓；维护默认仓及基础资料。 | `src/views/erp/stock/warehouse/`；`src/views/wms/md/warehouse/`；`engine.ts:39 raw` | 删除保护只查库存；未覆盖所有未执行单据引用。 | P0-04 同类风险 | 使用引用保护；无库存也不能删被订单引用的仓。 |
| 销售 | 销售订单创建与明细 | 已完成 | 客户、产品、数量、价格/税费及优惠字段，表单计算合计。 | `src/views/erp/sale/order/{index.vue,SaleOrderForm.vue,components/SaleOrderItemForm.vue}:submitForm/handleAdd`；`engine.ts:146 validateDocument` | 引擎校验弱于表单；同 SKU 多行可存，但 OMS 明确不接多行同 SKU。 | P1 | 入池前合并或建单时明确限制，不扩展复杂拆单。 |
| 销售 | 审核、反审核及状态 | 部分完成 | 10 未审核/20 已审核；已有出入库计数不可反审核；OMS 接管单不能从 ERP 改删/反审。 | `src/views/erp/sale/order/index.vue:handleUpdateStatus`；`engine.ts:198/261` | OMS 取消回写 ERP 为 10 加 `omsCancelled`，列表仍显示未审核，取消语义不清。 | P1 | 在已有列表显式显示取消/OMS 接管和履约状态。 |
| 销售 | ERP 销售单接入 OMS | 已完成 | 仅已审、未执行、无现存有效出库任务、未关联 OMS 的整单；沿用原单不重复生成。 | `channels.ts:49 erpIntakeReason/146 importErp`；`src/views/oms/sync/index.vue:26` | 不接部分出库及重复 SKU 行，是现有明确范围，不是假接入。 | — | 保留整单规则；仅补商品行兼容。 |
| 销售 | 出库单关联、已出库数量回写 | 已完成 | OMS 通过 erpOrderId/taskId，WMS 通过 bizOrderNo 找销售单；按 SKU 校验剩余量并回写行和整单 outCount。 | `engine.ts:129–142 complete`；`oms.ts:11 erpOrder/63 afterOmsShipment` | 单据间以单号作部分关联；ERP 列表关联入口不充分。 | P2 | 增加已有页面的关联展示，ID 优先；不新建销售模块。 |
| 采购 | 采购订单创建、审核、到货数量 | 已完成 | 采购明细、审批、inCount；收货校验审核状态/供应商/剩余量。 | `src/views/erp/purchase/order/`；`engine.ts:129–139 complete/261` | 没有预计到货日期和行级供应交期。 | P1 | 补基础交期参数。 |
| 采购 | 采购入库及 WMS 收货关联 | 存在缺陷 | 创建 ERP 入库单生成/更新 WMS 收货草稿；两端完成共用一次执行，正常不双重入库。 | `src/views/erp/purchase/in/`；`engine.ts:216–223/143/255`；`seed.ts:40/45` | WMS 可单边改关联收货单，ERP 入库明细不跟随（P0-02）。 | P0 | 关联单据唯一数量来源；校验或原子回写实收。 |
| 采购 | 采购建议、采购申请 | 缺失 | 当前只有手工采购单与入库。 | `workspaces.ts:erp.groups`；`seed.ts:33–40`；`src/views/erp/purchase/` | 缺货异常不能形成可追踪的补货需求/采购建议。 | P1 | 最小建议对象及“转现有采购单”，无需完整采购申请审批链。 |
| 采购 | 供应商交期、供货 SKU | 缺失 | supplier 为联系人/状态等资料；产品与采购单无结构化交期/默认供方关系。 | `seed.ts:14/19/36`；`src/views/erp/purchase/supplier/SupplierForm.vue` | 不能解释补货提前量和到货时间。 | P1 | supplier+SKU 交期、默认供应商、预计到货日。 |
| 采购 | 安全库存、补货基础参数 | 缺失 | 商品有 purchasePrice/salePrice/minPrice；**minPrice 是最低售价，不是安全库存**。 | `seed.ts:19`；`src/views/erp/product/product/ProductForm.vue` | 没有 SKU×仓维度安全量/补货点/目标量。 | P1 | 最少安全量、交期、目标量，不先开发预测算法。 |
| 采购 | 在途采购数量 | 部分完成 | 总览按已审 PO 的 totalCount−inCount 计算采购待入库量。 | `src/services/overview.ts:summarizeSupplyChain`；`seed.ts:36` | 没有按 SKU/仓/到货日期的在途明细、尚未收货与已收货的预计量视图。 | P1 | 从既有 PO 行派生剩余量，避免手填第二份总数。 |
| 库存 | 实物账面库存、多仓库存 | 已完成 | ERP 库存是 WMS inventory 同一表的视图；出入库、移库和盘点更新该表。 | `src/views/erp/stock/stock/index.vue`；`engine.ts:43 raw/93 stockMoves` | 当前 quantity 是账面实物量，不是所有业务场景的可用量。 | — | 保留单一台账。 |
| 库存 | 占用库存、可用库存 | 部分完成 | OMS 活动任务推导占用，检查时扣除其他订单；重复分配不重复占用。 | `oms.ts:47 reservedQuantity/51 availability`；`src/views/oms/components/OrderActions.vue:26` | ERP/WMS 库存表主要展示 quantity；普通出库草稿不占用，当前订单检查有“排除自己”口径。 | P1 | 提供统一实物/占用/冻结/可用读模型及口径说明。 |
| 库存 | 冻结/解冻 | 缺失 | omsBlocked 暂停任务，不是库存冻结；无冻结数量及冻结流水。 | `oms.ts:exception/reservedQuantity`；`seed.ts:23/29`；`engine.ts:93 stockMoves` | 问题库存无法隔离，影响后续库存准确性案例。 | P1 | 加最小冻结记录和数量，不扩展复杂审批。 |
| 库存 | 库存流水、调整 | 部分完成 | 入出库/移库/盘点写前后数量、单号；通过盘点调整库存。 | `src/views/erp/stock/record/index.vue`；`engine.ts:106–108 stockMoves/121–125 complete` | 盘点数小于 OMS 占用时被拒绝，不能据实记录有占用的实物短少；未与异常处理关联。 | P1 | 盘点如实记实物差异，同时阻断/释放或标识受影响占用，不能继续错误出库。 |

### 2.4 OMS 平台配置、渠道和接单

| 业务模块 | 功能名称 | 当前状态 | 实际实现说明 | 代码路径及关键函数 | 存在的问题 | 优先级 | 建议处理方式 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 平台 | 开放平台应用列表、应用状态 | 已完成 | 四个平台；未配置/配置中/待审核/可授权/停用/异常；服务商配置页面与商家渠道页分开。 | `src/views/settings/platforms/index.vue:open/save/operate`；`open-platform.ts:57 handlePlatform`；`src/config/platforms.ts` | 每平台一条本地应用记录，不是多应用管理；足够本期。 | — | 可收口，不增加应用中心。 |
| 平台 | 示例 App ID/凭证/回调/权限检查 | 已完成 | 仅接收 EXAMPLE 标识、example.com HTTPS 地址；凭证只存布尔状态，拒收 secret/token 字段；本地检查后可授权。 | `open-platform.ts:9 checkItems/65–79 handlePlatform` | 本地发布记录和检查不代表真实审核；界面已说明。 | — | 不引入真实密钥/回调服务。 |
| 平台 | 应用停用、重新启用 | 部分完成 | appBlockReason/shopBlockReason 同时约束授权、同步和失败重试，保留历史订单。 | `open-platform.ts:21 appBlockReason/28 shopBlockReason/80–81` | save 分支强制 enabled=true，编辑保存会改变“停用”意图；但需再检查才可授权。 | P2 | 保存配置保持启停字段，启用单独操作。 |
| 渠道 | 平台 Logo | 已完成 | 本地四个平台 SVG，选择卡/店铺表/配置页复用 BrandLogo；浏览器实际加载正常。 | `src/components/platform/BrandLogo.vue`；`public/platforms/`；`platforms.ts:PLATFORM_PROFILES` | 本次未审定品牌资源授权/官方最新版本。 | P2 | 不把“显示本地 Logo”写成官方认证。 |
| 渠道 | 分步骤新增店铺及店铺身份 | 已完成 | 选择平台→授权结果→确认绑定；身份来自预置商家目录，不靠手填编号即接入。 | `src/components/platform/ShopAuthorization.vue:start/result/bind`；`shop-auth.ts:10–40`；`channels.ts:42 createAuthorizedShop` | 仅提供预置身份，符合本地范围。 | — | 保留。 |
| 渠道 | 四平台授权教程、放大 | 已完成 | 本地 SVG 教学图、预览及官方说明链接；明确教学示意非官方截图；拼多多具体菜单标为未核实。 | `src/components/platform/TutorialDialog.vue`；`public/tutorials/`；`platforms.ts:steps/verified` | 本次只核对存在与加载，未重新核验外部官方教程时效。 | P2 | 后续维护文字/链接，不作为业务闭环阻断项。 |
| 渠道 | 应用配置与授权门禁 | 已完成 | 应用就绪、权限/指纹有效才能开始；应用代次变化使旧会话/授权不适用。 | `open-platform.ts:appBlockReason/shopBlockReason`；`shop-auth.ts:11/18–19` | 应用、店铺授权和连接状态分别保存，非同一个状态字段。 | — | 保留已有分层。 |
| 渠道 | 成功/拒绝/取消/超时/失败 | 已完成 | 有授权会话，5 分钟请求截止和本地 30 天有效期；失败不能绑定，重新授权可恢复。 | `shop-auth.ts:14/20–40 handleAuthorization`；`ShopAuthorization.vue:24` | 有效期是本地规则，非平台真实承诺。 | — | 不扩展真实 OAuth。 |
| 渠道 | 连接、重授权、启停、解绑、防重复 | 已完成 | 解绑保留店铺、来源及历史单；同平台同店铺复用；失效/停用/解绑不能同步。 | `src/views/oms/channels/index.vue:change/configure/sync/expire`；`channels.ts:42/166–185`；`open-platform.ts:28` | 未做真正多租户隔离，属于本期边界。 | — | 不做后台租户系统。 |
| 同步 | 独立平台来源池与手动同步 | 已完成 | 每店 5 条独立来源；支付/取消规则过滤、逐单处理、批次结果。 | `src/views/oms/sync/index.vue:execute`；`channels.ts:15/90 syncOne/126 syncShop` | 来源为本地预置，符合本期要求。 | — | 不增加真实接口。 |
| 同步 | 来源映射与重复同步防重 | 已完成 | 平台+店铺编号+平台单号唯一键；来源内容指纹不变跳过；ERP 用原单 ID。 | `channels.ts:sourceKey/90–118/146–163`；`order-origin.ts:sourceFingerprint` | 指纹未包含 phone；当前来源维护也没有电话字段。 | P2 | 将允许变更字段统一列入快照和指纹。 |
| 同步 | 日志、失败原因及重试 | 已完成 | 每单新增/更新/跳过/失败；单单克隆，不因一单失败污染成功项；可只重试失败来源。 | `channels.ts:121 logResult/126 syncShop/197 handleChannel`；`src/views/oms/sync/index.vue:28/31` | 应用/店铺门禁在批次前抛错时无新批次日志，界面有错误提示。 | P2 | 可补一条被拒绝执行记录，不扩展监控系统。 |
| 同步 | 周期配置与实际执行区分 | 已完成 | 可保存周期和开关，页面明确手动触发、关闭页面不运行。 | `channels.ts:configure`；`src/views/oms/channels/index.vue:saveRules`；`sync/index.vue:22` | 没有自动执行，属于已明确范围，不当作功能缺陷。 | 不纳入本期 | 无需后台定时任务。 |
| 接单 | ERP 整单接入 | 已完成 | 已审核资格校验、客户/商品/数量/优惠金额保留、原单复用、重复接入跳过。 | `channels.ts:49 erpIntakeReason/146 importErp`；`src/services/channels.ts:readChannels` | 正常企业订单主链已验证。 | — | 不重写。 |
| 接单 | 人工订单 | 已完成 | 辅助入口，客户/商品/正整数数量/价格检查，审核后生成 ERP 单一次。 | `src/views/oms/components/OrdersTable.vue:create`；`oms.ts:78/93 handleOms` | 暂无通用编辑已审核订单能力。 | P2 | 保持辅助入口。 |
| 接单 | 批量上传导入 | 缺失 | 当前批量 ERP 接入不是 Excel/CSV 上传订单导入。 | `OrdersTable.vue`；`sync/index.vue`；`src/config/axios/index.ts:upload` | 不影响两个目标案例。 | P2 | 暂不新增。 |
| 规则 | 平台 SKU 与内部 SKU 配对 | 部分完成 | 目前仅来源 skuCode 与内部 SKU code 完全相等匹配；未知编码失败。 | `channels.ts:73 resolveItems`；`sync/index.vue:30 来源单维护` | 没有平台/店铺维度映射，当前修复方式是改来源编码；与独立渠道商品模型不符。另有 P0-03 唯一性问题。 | P1 | 小型映射表+待配对队列，复用页面，不改源订单身份。 |
| 规则 | 基础支付/来源条件检查 | 已完成 | 待支付不可审/分仓；来源退款/取消/商品金额变化在作业前仍受检查。 | `order-origin.ts:9 assertSourceReady`；`oms.ts:review/allocate/pick/verify/beforeOmsShipment` | 不是只靠按钮禁用。 | — | 保留服务层检查。 |
| 规则 | 地址、支付等订单变更同步 | 部分完成 | 待审改单可更新；已审商品/金额变化失败并保留原单；地址等允许更新。 | `channels.ts:98–114 syncOne/187 source-update` | 已审变化没有专门待处理订单入口，可能留在履约中却不能继续；电话变更不支持。 | P1 | 将冲突变更转明确的待处理记录，提供接受/拒绝/取消的最小处理。 |
| 规则 | 平台取消同步 | 存在缺陷 | 单独取消能终止未出库订单和旧任务；出库后取消禁止库存回滚。 | `channels.ts:98/106/109 syncOne`；`oms.ts:68 cancel` | 同时商品变化/无法匹配与取消时，前置校验先失败，取消不能落地、占用不释放；出库门禁仍会阻断，非取消后可直接出库。 | P1 | 先处理终止性变化，再处理商业明细冲突；见 P1-02。 |

### 2.5 OMS 订单、履约与异常

| 业务模块 | 功能名称 | 当前状态 | 实际实现说明 | 代码路径及关键函数 | 存在的问题 | 优先级 | 建议处理方式 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 订单 | 列表、来源/店铺/状态筛选、分页 | 已完成 | 来源、平台、店铺、支付、审核、履约分离；查询/分页，进入详情。 | `src/views/oms/orders/index.vue`；`src/views/oms/components/OrdersTable.vue`；`src/services/oms.ts:readOms` | 未逐一人工遍历每个筛选组合。 | P2 | 不增加高级查询。 |
| 订单 | 详情、来源单据和操作记录 | 已完成 | 展示 sourceBusinessNo、ERP 单号、当前 WMS 任务、SKU、异常、history。 | `src/views/oms/orders/Detail.vue`；`oms.ts:10 recordOrderEvent`；`services/oms.ts:readOms` | 旧作废任务保留在 WMS，但详情只显示当前 taskId；主数据 CRUD 无完整操作审计。 | P2 | 异常案例需要时补历史任务小列表。 |
| 订单 | 单笔审核 | 已完成 | 仅待审核且来源有效；人工/电商生成一次 ERP，ERP 来源已审直接待履约。 | `oms.ts:11 erpOrder/93 handleOms`；`OrderActions.vue:19` | 受 P0-04 主数据悬空影响；正常链本身防重复。 | P0-04 | 修主数据守卫，不重写审核。 |
| 订单 | 批量审核 | 缺失 | 没有选择后批量审核处理；ERP 接入多选不是 OMS 批审。 | `OrdersTable.vue`；`oms.ts:handleOms` | 非目标案例必需。 | P2 | 暂缓。 |
| 履约 | 库存检查与可用量 | 已完成 | 按仓/SKU 汇总需求，扣除其他 OMS 活动任务占用；缺货不下发。 | `oms.ts:47 reservedQuantity/51 availability/101 allocate` | 冻结量与事实盘亏参见库存 P1，不把现有计算写成完整 ATP。 | P1 | 共用库存读模型。 |
| 履约 | 人工单仓分配及重新分配 | 已完成 | 选仓、检查、下发；重分使旧任务作废并释放占用，再新建。 | `OrderActions.vue:open/check/run`；`oms.ts:101–109/131–134` | 不拆单/不部分发货/无自动分仓规则。 | P2 | 本期保留单仓整单，不做规则引擎。 |
| 履约 | WMS 任务生成、占用、防重复 | 已完成 | 分配不扣实物；草稿+关联 OMS+活动状态推导占用；已有任务不能再下发。 | `oms.ts:101–109 handleOms/47 reservedQuantity`；`engine.ts:197` | 普通非 OMS 草稿不预占，不能混作全仓可售量。 | P1 | 明确并统一库存口径。 |
| 履约 | 出库结果与 ERP/OMS 回写 | 已完成 | verified 后仓储 complete：库存、流水、ERP outCount、OMS completed 同次提交。 | `oms.ts:56 beforeOmsShipment/63 afterOmsShipment`；`engine.ts:111 complete` | 完成仅代表仓库出库，不等于配送签收。 | — | 保持该完成定义。 |
| 履约 | 物流渠道、打包、运单/面单 | 缺失 | 无承运商/包裹/运单对象；WMS 单据打印是内部作业单，不是物流面单。 | `src/components/OmsTaskDialog.vue`；`src/views/wms/order/shipment/ShipmentOrderPrint.vue`；`seed.ts:26/41` | 无基础发运追踪凭证。 | P1 | 最小包裹数量、承运商、虚构运单号及关联；不接真实物流。 |
| 异常 | 缺货 | 部分完成 | 不足生成异常，不建任务；有人工恢复、重分、取消和结果记录。 | `oms.ts:101–106 allocate/124 resolve`；`src/views/oms/exceptions/index.vue` | 不生成补货建议，也不关联采购需求。 | P1 | 补最小补货需求关联。 |
| 异常 | 拣货/库存差异 | 部分完成 | 手动报告或库存检查不通过可暂停；单独差异继续会重置 released。 | `oms.ts:111–122/137`；`src/components/OmsTaskDialog.vue` | 没实拣/实复核数、差异数量和独立纠偏结果；叠加异常可绕过重置（P0-01）。 | P0/P1 | 先修恢复守卫，再补最少数量记录。 |
| 异常 | 订单拦截 | 存在缺陷 | 未出库允许原因拦截，暂停作业；正常解除后恢复。 | `oms.ts:95–98/124–141`；`OrderActions.vue:21` | 与差异叠加时按所选类型恢复并一并关其他异常，造成 P0-01。 | P0 | 按全部阻断原因决定恢复阶段。 |
| 异常 | 订单取消、释放占用 | 已完成 | 必填原因、作废旧任务、ERP 标记、关闭异常；终态禁止继续。 | `oms.ts:68 cancel/93–98`；`engine.ts:113/197–198` | ERP 列表取消语义需要改善；复合来源取消见 P1-02。 | P1 | 补展示和同步分支，不另造取消系统。 |
| 异常 | 出库超时 | 部分完成 | 手工扫描 dueTime，异常去重、暂停和人工处理。 | `src/views/oms/home/index.vue`；`oms.ts:87–90 handleOms` | 恢复后不更新 dueTime，下次手工检查会再次超时；没有自动执行但本期不要求。 | P2 | 明确恢复时限/延期记录。 |
| 异常 | 旧任务作废、跳步及重复执行保护 | 部分完成 | 正常取消/重分后旧任务不能出库，正常阶段不可跳过，完成不可重复扣减。 | `oms.ts:56/111/131`；`engine.ts:112 complete` | 单一异常测试通过，不覆盖 P0-01 的组合绕过。 | P0 | 加组合守卫与反例回归。 |
| 监控 | 履约总览、状态统计及下钻 | 已完成 | readOms 按订单状态计数，订单列表共用同一数据，近期订单及手动超时。 | `src/views/oms/home/index.vue`；`src/services/oms.ts:readOms` | 同步冲突留履约中时，监控没有体现阻断，见 P1-02。 | P1 | 显示明确的业务阻断标签。 |
| 售后 | 退货申请/退货单/原单关联 | 缺失 | ERP 的 returnCount 展示和字典存在，不是可执行售后单据。 | `src/views/erp/sale/order/index.vue:111/190`；`seed.ts:36`；`docs/pages.json` | 出库后取消/退款只提示需售后，无处理链。 | P2 | 两个目标案例不做售后闭环时暂缓，并明确范围。 |
| 售后 | 退款状态处理 | 部分完成 | 平台 source.paymentStatus 可为 refunded，出库前阻断/拦截，出库后拒绝直接回滚。 | `order-origin.ts:5/13`；`channels.ts:107/110` | 没有退款申请、审核、退款单及退货退款匹配。 | P2 | 保留保护，不建设财务退款。 |

### 2.6 WMS

| 业务模块 | 功能名称 | 当前状态 | 实际实现说明 | 代码路径及关键函数 | 存在的问题 | 优先级 | 建议处理方式 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 主数据 | 仓库、SKU、分类、品牌、往来企业 | 部分完成 | 对应 `/wms/md/warehouse、item、item/category、item/brand、merchant`；共享 ERP 映射。 | `src/views/wms/md/` 下同路径 `index.vue/*Form.vue`；`engine.ts:38 raw/209/268` | SKU 唯一性、同步和引用问题同 ERP，不算另一套独立资料。 | P0/P1 | 修共享规则，不新增 CRUD。 |
| 主数据 | 库位信息 | 缺失 | 实际库存只有 warehouseId+skuId，没有库区/货架/库位对象。 | `seed.ts:29`；`src/views/wms/inventory/index/index.vue`；`workspaces.ts:wms.groups` | 遗留 MES 常量“库位”未接路由/业务。 | P2 | 当前仓级案例够用，暂不增加库位系统。 |
| 入库 | 采购入库任务与收货 | 部分完成 | ERP 入库生成 WMS receipt；普通 receipt 可手工建改并填数量，执行增库。 | `src/views/wms/order/receipt/{index.vue,ReceiptOrderForm.vue}:submitForm/handleComplete`；`engine.ts:216/111` | 无独立到货、实收、差异确认阶段；关联数量存在 P0-02。 | P0/P1 | 关联单据实收数统一，最少留应收/实收/差异。 |
| 入库 | 数量确认、部分到货和差异 | 部分完成 | 可填正数，不能超过 PO 同 SKU 剩余量；可按多张收货累计。 | `ReceiptOrderForm.vue:validateDetails/buildSubmitData`；`engine.ts:135–139` | 修改关联单的数量未反映 ERP 入库；差异只有备注，收货日期/交期分析不够。 | P0/P1 | 不增加复杂质检，只做可追踪实收。 |
| 入库 | 库存增加与 ERP 回写 | 存在缺陷 | 正常单增库一次，回写 PO inCount、ERP 入库 status20；重复完成受限。 | `engine.ts:140–143 complete/255`；`tests/mock.test.ts:12/21` | 正常计数正确；单边编辑破坏入库单数量一致（P0-02）。 | P0 | 在同一提交中校验/更新所有关联数量。 |
| 出库 | 接收 OMS 任务 | 已完成 | 关联任务可在列表打开作业；禁止普通编辑/删除/取消破坏 OMS 关系。 | `src/views/wms/order/shipment/index.vue`；`engine.ts:197`；`oms.ts:101` | OMS “前往 WMS”带 no 查询，但列表不读取 route.query.no，显示所有单。 | P2 | 补查询回填/定位即可。 |
| 出库 | 拣货、数量确认 | 部分完成 | released→picked；基于订单全量确认，无实际数量输入。 | `src/components/OmsTaskDialog.vue:run`；`oms.ts:111–117` | 不能量化少拣、多拣或部分完成。 | P1 | 每 SKU 记录需求、实拣、差异；仍保持整单履约。 |
| 出库 | 复核与复核差异 | 部分完成 | picked→verified；可文字报告差异暂停。 | `OmsTaskDialog.vue`；`oms.ts:111–122` | 无实复核数，差异与重新作业闭环不足，叠加恢复有 P0。 | P0/P1 | 同上，先修恢复规则。 |
| 出库 | 打包/交接 | 缺失 | 复核后直接确认出库，无包裹及交接记录。 | `OmsTaskDialog.vue`；`oms.ts:STAGES` | 不需要完整商业作业，但基础发运凭证欠缺。 | P1 | 简化包装确认与发运记录；不做波次/PDA。 |
| 出库 | 面单、运单 | 缺失 | 内部单据打印存在，未生成物流面单或运单数据。 | `src/views/wms/order/shipment/ShipmentOrderPrint.vue`；`seed.ts` | 不能跟踪承运商/包裹。 | P1 | 与 OMS 共用最小本地发运对象。 |
| 出库 | 确认、扣减和反馈 | 已完成 | 数量不足拒绝、已完成拒绝再执行、写库存流水和 ERP/OMS 状态。 | `engine.ts:111 complete/93 stockMoves`；`oms.ts:beforeOmsShipment/afterOmsShipment` | P0-01 会使非法恢复后的阶段看似满足守卫。 | P0-01 | 加强差异守卫，不重写库存执行。 |
| 其他 | 移库 | 已完成 | 库存选择、来源/目标仓、数量；同仓拒绝、两端增减，总量不变。 | `src/views/wms/order/movement/MovementOrderForm.vue:handleComplete`；`engine.ts:120 complete` | 这是跨仓一步完成调拨，不是带运输在途的调拨，也不是库位移动。 | P2 | 保持明确边界。 |
| 其他 | 盘点 | 部分完成 | 拉账面量、填实盘、校验账面未被其他业务改动、执行差额与流水。 | `src/views/wms/order/check/CheckOrderForm.vue:handleImportAllInventory/handleComplete`；`engine.ts:121–125` | 有占用的真实短少被 stockMoves 拒绝；冻结、异常、重新分配未关联。 | P1 | 最小实物差异闭环。 |
| 其他 | 冻结/解冻 | 缺失 | 无冻结单或 frozenQuantity；暂停订单不等于冻结商品。 | `seed.ts:23/29`；`engine.ts:93`；`oms.ts:47` | 问题库存与正常库存未分开。 | P1 | 与共享库存 P1 合并实现。 |
| 其他 | 退货入库 | 部分完成 | 入库类型字典有“退货入库”，通用 receipt 可增加库存。 | `src/mock/dictionaries.json:184`；`ReceiptOrderForm.vue`；`engine.ts:115/129` | 没有退货申请、原销售明细/退货数量校验和退款关联；不能因类型选项就算售后完成。 | P2 | 本期不依赖售后时保持部分完成。 |
| 库存 | 多仓库存查询和库存流水 | 已完成 | `/wms/inventory/index、history`；仓/SKU/单号等查询、前后量；与 ERP 同表。 | `src/views/wms/inventory/{index,history}/index.vue`；`engine.ts:43–44/108` | 无库位批次/有效期库存，非本期必需。 | — | 不扩展复杂库存维度。 |
| 总览 | 仓储工作台 | 已完成 | 入出移盘数量与趋势、库存分布及快捷入口。 | `src/views/wms/home/index.vue`；`engine.ts:157 stats` | 为业务台账统计，不是仓储效率预测。 | — | 后续案例按需要补指标。 |

## 3. 跨模块业务链审计

### 3.1 共同数据与状态约束

| 检查项 | 当前结论 | 证据与限制 |
| --- | --- | --- |
| 统一 SKU | 初始与正常建单共用 ID，但维护安全性有缺陷。 | `erp/product.id = wms/item.id = skus[0].id = OMS items.skuId`；`engine.ts:209/227`。重复编码和删除引用见 P0-03/04。 |
| 统一仓库 | 仓库共用 ERP 表和 ID。 | `engine.ts:39 raw`；OMS warehouseId、WMS warehouseId 都指向该表。删除引用保护需加强。 |
| 来源追踪 | 平台源、ERP 原单、人工来源分开。 | sourceType/sourceKey/sourceBusinessNo/sourceOrderId，平台 shopId/platform，ERP erpOrderId；`channels.ts:90/146`。 |
| 防重复接单/生成 ERP | 正常重复同步、重复接入、重复审核受保护。 | 平台来源映射与指纹；ERP 双向 OMS 关联；`oms.ts:11 erpOrder` 已关联则复用。 |
| 下发占用 | 单仓任务派生占用，不扣实物；重复下发拒绝。 | `oms.ts:47/101`；取消/作废 task.status5 不再计入。 |
| 出库一次扣减 | 完成状态0→4；重复完成拒绝，库存不足失败不提交。 | `engine.ts:112/93/140`；正向探针、现有测试均验证。 |
| 取消/旧任务保护 | 本地取消、重新分配后的旧任务不能出库。 | `oms.ts:68/131`；`beforeOmsShipment`；平台复合取消存在“未完成取消”P1，不是取消后出库守卫失效。 |
| 差异作业守卫 | 单独差异恢复会重拣；多异常恢复可绕过。 | `oms.ts:137` 只看所选异常，140 行却关闭全部；P0-01。 |
| 数量一致性 | 正常销售/收货计数一致；单边改关联 receipt 破坏数量。 | `engine.ts:135–143`；P0-02。 |
| 状态一致性 | 同步、支付、审核、履约、WMS 作业字段已分离。 | 来源冲突仍可能只在日志失败、OMS 停留履约中；ERP 取消仍显示未审核，见 P1。 |
| 刷新恢复 | 同 origin 操作后可恢复应用/店铺/订单/任务/关联。 | `database/commit`；58 项中的持久化测试；本次浏览器完成单刷新保持。 |
| 历史追踪 | OMS 事件、同步批次、库存流水、旧任务均保留。 | `recordOrderEvent/logResult/stockMoves`；不是全站不可篡改审计日志；当前详情没有完整历史任务列表。 |

### 3.2 链路 A：电商订单履约

| 环节 | 已实现能力/数据关联 | 缺口或风险 |
| --- | --- | --- |
| 平台应用→商家授权 | platform/app 的 ready、enabled、检查指纹、generation 与 shop 授权状态分别验证；身份取 platform/merchant-shop，成功后绑定。 | 本地流程完整，不要求真实平台；停用后保存配置意图见 P2。 |
| 平台源→OMS 订单池 | 独立 `oms/platform-order`；sourceKey 映射 OMS，保留平台/店铺/来源单号/支付。批次逐单结果、失败重试。 | 无渠道 SKU 映射；重复内部编码会错商品。 |
| 审核→ERP 销售单 | pending_review 且来源有效才通过；创建一次 ERP 单并双向关联。 | 被删主数据可能仍过审；审核后商业变更没有完整冲突处理。 |
| 库存→分仓 | 按统一 SKU/仓及活动任务占用判断；充足才生成 WMS 草稿并保存 taskId/omsOrderId。 | 无冻结量、自动分仓不是必需；当前单仓整单足够。 |
| 拣货→复核→出库 | task.omsStage 顺序推进；complete 扣实物、写流水、ERP outCount 和 OMS completed。 | 实际数量仅全量确认；叠加异常恢复可能跳过重作业；无包裹/运单。 |
| 结果 | 正常链在浏览器完成；平台待支付/取消不会直接成为可分仓单。 | 不能据此声称复杂异常链全部可靠。 |

实际浏览器样例：淘宝店铺 9101 `TB-SHOP-1-001` → `OMS-202611-100232` → `SO-202611-100237` → `CK-202611-100239`，SKU-001×1，审核、分仓、拣货、复核、出库后 OMS 完成。初次同步结果新增2/更新0/跳过2/失败1；失败项为未知 SKU，符合当前规则。这些新 ID 是本次隔离 origin 的操作结果，**不是修改过原工程种子，也不要求用户原端口存在这些新单号**。

### 3.3 链路 B：企业订单履约

| 环节 | 已实现能力/数据关联 | 缺口或风险 |
| --- | --- | --- |
| ERP 建单→审核 | 原销售表单可创建，10→20 审核。 | 同 SKU 多行可存，OMS 不接；需合并/限制。 |
| ERP→OMS | erpIntakeReason 排除未审、已出库、已有有效 WMS 任务、已关联单；importErp 复用原 erpOrderId，保存原优惠金额快照。 | 只接未执行整单，部分出库不接是明确范围，不是缺陷。 |
| OMS→WMS | ERP 来源接入即 approved，进入同一库存检查、单仓分配和作业链。 | 同样受主数据、异常及库存口径 P0/P1 影响。 |
| 出库反馈 | WMS 按原 ERP 单校验剩余量并回写 outCount；OMS completed；不新增第二张 ERP 单。 | ERP 列表取消和 OMS 接管状态不直观。 |

实际浏览器样例：原单 `SO-202611-005`（ERP ID2005，SKU-005×8、SKU-007×6，总14件/372元）→ `OMS-202611-100242` → `CK-202611-100245` → OMS完成；原 ERP 单显示总14、出库14、退货0。浏览器使用已有已审 ERP 单验证接入段；**新建→审核→接入**的完整组合由现有 `tests/channels.test.ts:118` 覆盖，本次执行通过，不能混称该新建段也做了浏览器手工录入。

### 3.4 链路 C：采购补货

| 环节 | 当前能力 | 审计结论 |
| --- | --- | --- |
| 库存不足 | OMS 分仓不足产生 stock_shortage，有 SKU 和需求数量。 | 已实现发现，但没有补货需求单与该异常关联。 |
| 采购建议/申请 | 无建议对象、补货参数计算或转采购入口。 | **中断点一：缺失。** 当前只能跳到人工建 PO，丢失缺货→补货来源关系。 |
| PO 建立/审批 | 可手工建单、选择供应商/商品/数量并审核。 | 可用；缺交期、预计到货、供应商供货 SKU 关系。 |
| 到货/入库 | ERP 入库关联 orderId/orderItemId，生成 WMS receipt.erpPurchaseInId；WMS 按 bizOrderNo 校验父 PO 并累计 inCount。 | 正常完成可用；**中断点二：关联收货改数量造成 ERP 入库与实物不一致（P0-02）。** |
| 库存恢复 | 收货执行增加共享 inventory 并写流水。 | 正常可用。没有把恢复量反馈到具体补货需求/缺货单；可人工处理异常、重新分配。 |
| 预测基础 | 当前 PO 剩余量可派生在途；现有订单和库存流水可作为基础样本。 | 缺结构化安全量/交期/到货日期及足量连续需求样本，不能把现有少量固定种子当成已经具备预测数据集。 |

正常采购探针：ERP 入库3001审批→WMS收货4010完成→SKU1/仓1增加12、PO1001 inCount=12、ERP入库status20；再次从 WMS 完成被拒绝。该正向结果不消除 P0-02 的单边编辑反例。

建议的数据关系保持简洁：补货需求引用异常/缺货 SKU；建议转已有 PO，保存 suggestionId；PO 行保存预计到货日；receipt/ERP入库保存应收和实收；共享库存写事实流水。无需预测服务、消息队列或新增一套采购系统。

## 4. P0 / P1 / P2 缺口清单

### 4.1 P0：必须先修复

以下四项均通过**当前源码隔离副本的实际本地业务函数调用**复现，不是根据按钮名称推测，也不冒称做过四条浏览器复现。每条探针使用全新种子，失败/异常场景没有写入用户原有 8790 站点存储。

#### P0-01 多异常恢复绕过重新拣货/复核

- **发现位置**：`src/mock/oms.ts:124–141 handleOms(resolve)`，尤其137行只在所选异常为 stock_difference 时重置阶段，140行却关闭全部未处理异常；`beforeOmsShipment:56–61` 仅验证订单状态、blocked、verified。界面路径来自 `OrderActions.vue:21` 和 `src/views/oms/exceptions/index.vue:open/resolve`。
- **复现条件**：待履约8002分配仓1→pick→verify→report-difference（复核后发现差异）→intercept（客户暂缓）→选择新增的 intercept 异常，resolution=continue，填写“客户同意继续”。
- **实际结果**：两个异常都被标为 resolved；task.omsStage 仍为 verified；不重新拣货/复核，直接 complete 成功，OMS status=completed。探针输出 `stageAfterRestore="verified"`、`finalStatus="completed"`。
- **业务影响**：处理客户拦截误替代实物差异处理；任务可以绕过关键作业控制，直接影响异常履约案例可信度。
- **修复建议**：恢复时检查该订单全部未解决阻断原因。最小方案是存在任一实物差异即要求差异处理结果与 released 重置；出库再次核验没有未解决差异，不能仅信任阶段枚举。关闭异常必须与实际处理范围一致。无需复杂工单引擎。
- **是否阻碍后续案例**：**是，直接阻碍订单异常履约案例**。

#### P0-02 关联采购入库单与实际收货数量不一致

- **发现位置**：`engine.ts:197` 只保护 OMS 出库任务；通用 update 允许修改草稿 receipt；`complete:135–143` 只更新父 PO 的 inCount 和 ERP 入库状态，未核对/回写 ERP 入库明细。`src/views/wms/order/receipt/index.vue:503 canUpdateReceiptOrder` 只按状态判断；`ReceiptOrderForm.vue:submitForm/handleComplete` 可以保存数量。
- **复现条件**：初始 ERP入库3001原计划SKU1×12，关联 WMS收货4010。将4010明细 quantity及合计由12改5，保存并完成；父 PO1001 余量足够，因此正常通过。
- **实际结果**：库存只增加5，PO inCount=5；ERP入库3001却 status=20、totalCount=12、items[0].count=12。没有误扣两次，但形成已完成单据数量矛盾。
- **业务影响**：采购实到量、收货记录、ERP入库单无法对账；后续补货效果和到货率分析失真。
- **修复建议**：明确计划数、实收数与入库数；关联 receipt 不得独立改成与 ERP 入库矛盾的数据。可选择锁定原明细并记录实收，或以 WMS 实收为事实原子回写 ERP 入库行/合计和 PO计数；保留部分到货与剩余量，不要求商业级收货系统。
- **是否阻碍后续案例**：**是，直接阻碍采购补货案例及数量验收**。

#### P0-03 重复 SKU 编码造成电商订单错商品

- **发现位置**：`engine.ts:205 dispatch` 唯一性只检查顶层 row.code/no，209行处理 skus 但不校验全局编码；`channels.ts:77 resolveItems` 使用 `.find(x=>x.code===item.skuCode)`；`src/views/wms/md/item/ItemForm.vue:77/271` 编码可填、提交无全库唯一校验。
- **复现条件**：WMS新增商品“错误映射商品”，顶层商品code填独立值，唯一规格code填已有`SKU-001`；再同步淘宝店9101。
- **实际结果**：新商品创建成功（本次探针ID100227）；来源 `TB-SHOP-1-001` 的 SKU-001 预期内部ID1，实际 OMS items[0].skuId=100227。由于新增项置于前方，先匹配到新商品，仍报同步成功。
- **业务影响**：来源编码相同就静默写错商品、后续库存检查及出库都可能围绕错误 SKU，属于商品身份错误而不是普通筛选问题。
- **修复建议**：新增/修改时全库校验 SKU code 非空唯一，更新排除自身；兼容检查旧数据，不清空历史。同步发现0个匹配记失败，发现多个匹配也必须失败；再补平台 SKU 映射（P1-01）。
- **是否阻碍后续案例**：**是，影响所有接单和库存案例**。

#### P0-04 主数据可删除成悬空引用，订单仍可审核

- **发现位置**：`engine.ts:234–245 dispatch(delete)` 产品/WMS商品/仓库只检查 inventory，客户/供应商只检查 ERP单；删除不同时处理镜像。`oms.ts:78 create` 建单时校验产品，但93行审核依赖来源检查；人工来源 `order-origin.ts:assertSourceReady` 不重新核验产品引用；`oms.ts:11 erpOrder` 直接按已有明细生成 ERP单。
- **复现条件**：新增尚无库存的 ERP商品→在 OMS人工录单选择此商品并保存待审核→ERP删除该商品→OMS审核原订单。
- **实际结果**：ERP商品已不存在，WMS item仍存在；OMS status=approved，生成的ERP销售行仍引用已删除ID（探针100227）。这是可实际执行的悬空业务关系。
- **业务影响**：订单商品名称/价格资料缺失，后续查询和库存事实不一致，历史单据无法稳定追踪。客户、仓库存在同类保护范围不足的源码风险，但本次直接复现的是商品。
- **修复建议**：建立共用“是否被业务引用”检查，覆盖 OMS、来源映射/来源单、ERP单、WMS单和库存；有引用仅停用，保留历史快照；审核/下发/执行再核验必要资料存在和状态。两个镜像不能只删一侧。
- **是否阻碍后续案例**：**是，影响主数据、单据关系与历史追溯**。

### 4.2 P1：基础收口前集中补齐

| 编号 | 发现位置与问题 | 业务影响/复现或证据 | 最小修复建议 | 是否阻碍目标案例 |
| --- | --- | --- | --- | --- |
| P1-01 | `channels.ts:73 resolveItems`；`sync/index.vue:30` 无渠道SKU映射，仅直接对内部编码。 | 预置未知SKU只能改来源编码后重试，不能表达“店铺商品编码不同但对应同一内部商品”。 | 以平台+店铺+来源SKU维护映射到内部skuId；失败记录指向待配对，不改历史来源身份。 | 是，多渠道订单基础。 |
| P1-02 | `channels.ts:98/106/109 syncOne`；审核后商业变化只失败，取消处理排在后；`order-origin.ts:13–14` 只能阻止继续。 | 已审核并分配淘宝来源单，来源同时取消且数量+1，再同步：该单失败“已审核订单的商品或金额发生变化”；OMS仍fulfilling，WMS仍status0，占用保留。pick被来源门禁阻止。该反例已执行；**不能写成“已取消订单仍可出库”**。 | 取消等终止性事件优先且幂等地终止任务/释放占用；改单冲突显式标为待处理并可采取取消/重新接收等有限方案。 | 是，异常履约入口与状态一致性。 |
| P1-03 | `oms.ts:47/51`；`engine.ts:93 stockMoves`；ERP/WMS库存表只展示quantity，缺冻结与实物差异闭环。 | 实际探针：SKU2仓1账面59，分配8002后，盘点实盘5执行被“库存已被其他订单占用”拒绝，账面仍59。系统保护可售占用，却无法登记真实短少。 | 统一实物/占用/冻结/可用读模型；盘点事实与履约阻断联动，可用不足可为0并标异常，不能为保持占用而拒记真实盘亏。 | 是，库存准确性和库存优化案例核心。 |
| P1-04 | `seed.ts:14/19/36`、供应商/产品/采购表单、`overview.ts:summarizeSupplyChain`。缺安全库存/交期/预计到货/建议对象；在途仅总览剩余量。 | 库存不足到采购建议处中断；无法判断何时补、补多少、已在途多少。 | 增SKU×仓参数、SKU供方交期、PO预计到货、行级在途派生、建议转现有PO及关联ID；准备可解释的连续需求样本。 | 是，采购预测及智能补货的前提。 |
| P1-05 | `OmsTaskDialog.vue`、`oms.ts:111–122`；`ReceiptOrderForm.vue`。作业全量确认，差异只有文字。 | 不能量化“需求5、实拣3、短少2”，也不能对收货应收/实收做一致记录；尚未构成差异数量闭环。 | 少量行级实拣/实复核/实收及差异原因字段；未满足数量/处理守卫不能出库，不做拆单/波次/PDA。 | 是，订单差异和供应到货分析。 |
| P1-06 | `oms.ts:STAGES`、`OmsTaskDialog.vue`、`ShipmentOrderPrint.vue` 无发运对象。 | 只有仓库完成，无法通过包裹/运单证明交接；普通打印不是面单。 | 简化打包确认、承运商、虚构运单号、发运时间与任务关联；所有生成在本地。 | 限定为出库前案例可先不依赖；基础发运追踪需补。 |
| P1-07 | `engine.ts:209–214/227–230 enrich`；`oms.ts:73 cancel`；ERP原列表。主数据镜像/单位/取消显示不统一。 | 实际改ERP商品1售价999/条码AUDIT-NEW-BARCODE后，WMS规格仍售价20/条码BC000001；WMS更新强制ERP status0、ERP更新重设默认品牌/件；取消ERP仍显示未审核。 | 在既有映射集中维护价格/条码/状态/单位/品牌；明确可变主数据与历史单据快照；已有列表显示取消及OMS接管。 | 是，数据口径与操作理解；不需新页面。 |
| P1-08 | `scripts/check-ui.mjs:99–100`、`docs/01～05`、`docs/evidence/*.json`。回归和文档滞后。 | 本次DOM脚本在寻找旧“请输入店铺名称”表单时超时；现已是三步授权。旧文档30页/43测试，旧evidence甚至26测试，且称各平台均已接入，未涵盖新应用门禁。 | 基础修复时更新原回归脚本及01～05，纳入新授权/复合异常/收货/主数据反例；保留真实执行分层记录。**本次按要求未改这些文件。** | 是，影响收口验收可信度。 |

### 4.3 P2：可暂缓，避免继续扩普通功能

| 问题 | 发现位置/现状 | 建议与影响 |
| --- | --- | --- |
| 批量审核、文件导入、完整退货售后 | `OrdersTable.vue` 无批审/文件导入；`seed.ts` 无售后单对象；returnCount/类型下拉不等于售后。 | 两个重点案例不依赖退货时暂缓；出库后退款明确进入范围外待处理，不伪造自动回滚。 |
| 超时恢复缺延期记录 | `oms.ts:87–90/137` 未改dueTime。 | 人工恢复后再次扫描会重报；可加延期/承诺时间，无需调度服务。 |
| 关联任务定位、历史任务视图 | `Detail.vue` 跳转携带no；`shipment/index.vue:478 getDefaultQueryParams/629 onMounted` 不读取query；详情仅当前taskId。 | 浏览器实见跳转到新任务URL却列出4单；补no查询回填和旧任务列表，防操作时找错行，不另建中心。 |
| 保存应用解除停用意图 | `open-platform.ts:73 handlePlatform(save)` 固定enabled=true。 | 本地源码可见，未另做浏览器复现；保存应保持停用，启用独立。未重检查前仍不能同步，不等于直接绕过门禁。 |
| 多标签、备份及静态子目录资源 | `engine.ts` 无storage事件；`BrandLogo.vue/TutorialDialog.vue` 使用`/platforms`、`/tutorials`根路径。 | 当前按单标签单origin使用。后补本地备份/变更提示；若静态部署在子目录，需核对根路径资源。此次未做子目录部署，不冒称已失败。 |
| 首屏体积/高级筛选/附件/打印 | 构建主JS约1.75MB（gzip约566KB）；`UploadFile.vue`明确未开放；财务付款/退货等遗留筛选不代表完整财务逻辑。 | 体积是警告非构建失败；附件/打印机/高级筛选非核心，暂缓。不要以补CRUD或报表为由继续扩菜单。 |

### 4.4 不纳入本期

真实后端、数据库、Redis/队列、云端调度、真实电商API/OAuth/Token、支付退款执行、物流接口、短信邮件、生产MRP、完整财务/售后/TMS、复杂波次和库位、PDA/设备、真正多租户权限与分布式事务。它们不是本次P0/P1修复的前提，也不应成为继续扩基础系统的理由。

## 5. 一次性基础改造建议

建议以**六个小范围改造包**收口，全部复用现有页面、引擎与localStorage，不更换技术栈，不新建第二套系统。以下仅为下一阶段建议，本次没有实施。

| 顺序 | 改造包 | 限定内容 | 收口标准 |
| --- | --- | --- | --- |
| 1 | 四项P0规则修复 | 异常恢复按全部阻断原因决定阶段；收货单/ERP入库数量原子一致；SKU唯一；引用资料禁止硬删并二次校验。 | 四条反例均不能再造成错状态/错数量/错商品/悬空单；正常链仍通过。 |
| 2 | 接单兼容与冲突处理 | 最小渠道SKU映射；平台取消优先；商业变更明确待处理；ERP重复SKU行合并或明确限制。 | 同源重复不建单；映射失败可配对重试；复合取消释放旧任务占用，历史不丢。 |
| 3 | 统一库存及差异数量 | 统一实物、占用、冻结、可用口径；据实盘亏、受影响任务暂停；实拣/实复核数量；共享主数据字段/单位修正。 | “账面足、实物少”能真实落数并阻止错误出库，处理后重新作业；ERP/OMS/WMS展示同一事实。 |
| 4 | 最小采购补货底座 | 安全量/目标量、SKU供方交期、PO预计到货与行级在途、建议引用缺货并转已有PO、实收回写。 | 缺货需求→采购建议→PO→收货→共享库存增加可追溯；建议/在途不被重复计入。**不开发预测模型。** |
| 5 | 简化发运和状态展示 | 一个本地包裹/发运记录、承运商/虚构运单号；ERP取消和OMS接管标签；跳转任务能定位。 | 发运凭证可追溯，仓库完成不冒充签收；取消不显示成可再执行的普通未审单。 |
| 6 | 回归与文档统一 | 修旧DOM脚本；补P0/P1场景、刷新和重复操作；同步01～05与验收记录。 | 构建、现有测试、反例回归、两条正常履约和采购链全部有实测记录，范围边界写清。 |

完成后建议冻结：现有主数据CRUD、单仓整单履约、人工分仓、简化收货/拣货/复核/出库、跨仓一步调拨、仓级库存、渠道本地接单。**不再追求补齐商业ERP/OMS/WMS的所有标准菜单。**

冻结后的两个业务优化方向：

- **订单异常履约与协同**：在已有缺货/差异/拦截/超时对象上设计原因识别、影响订单、处理方案、责任人与时限；不把当前“文字报告差异”包装为已经完整闭环。
- **采购预测、库存优化与补货**：在共享库存、真实出库/需求样本、交期、在途和补货参数上比较建议策略与指标；不先堆完整MRP或财务。

如果第一轮只做出库前差异案例，打包/运单可以排在差异及采购底座之后；但仍须明确其尚未实现。完整售后、批量导入、波次库位、高级报表均不作为上述收口的强制项。

## 6. 验证记录

### 6.1 执行环境与隔离

- 使用当前工作区源码制作临时副本，复用已安装node_modules；不是从旧ZIP恢复。原工程源码、原浏览器8790数据未用于异常探针。
- Node.js实际为22.22.1（满足≥22.18）；packageManager声明pnpm10.32.1。由于本机全局pnpm不可直接调用，本次通过项目现有Node运行Vite/Node测试脚本，**没有重新安装依赖，不宣称验证了干净机器在线安装**。
- 临时工作目录：`/var/folders/0x/f92nh9s93zx2s_3pthqk6wqr0000gn/T/supply-chain-audit-20261122-q4b3y589/project`。构建生成的dist、自动导入声明和日志都在临时副本，避免构建插件改动原源码。
- 真实浏览器预览使用`http://127.0.0.1:8891/`，hash路由，与用户原8790的localStorage隔离；仅本地静态HTTP预览，没有启动业务后端。

### 6.2 构建、测试与来源核对

| 实际执行 | 结果 | 证明范围与限制 |
| --- | --- | --- |
| `node node_modules/vite/bin/vite.js build` | **成功**，约2秒；大chunk警告 | 验证当前生产资源能打包。Vite构建不等于独立TypeScript类型检查，本次未执行单独类型检查。 |
| `node --experimental-strip-types --test tests/*.test.ts` | **58通过、0失败、0跳过** | 包含库存原子性、一次执行、OMS主链、单异常、来源/支付/取消、ERP复用、授权A～F及持久化、工作台隔离等；不覆盖本次新发现的四个反例。 |
| `node scripts/check-ui.mjs` | **失败**，`Timeout: 新增店铺表单`，第99行 | 脚本仍查`placeholder="请输入店铺名称"`，当前三步授权无此字段。在此之前的工作台切换、8001/8002审核分配出库、基础异常处理等断言已执行；其后的新渠道、全页面回归没有完成，不能报整套DOM通过。 |
| `python3 scripts/check_source.py`（原独立工程） | **通过：114个已提取原文件哈希保持不变** | 核对购买项目提取来源未变化，不代表复制后的独立页面仍逐字等同原始文件。 |
| 额外隔离反例探针 | **4项P0、3项P1成功复现** | 直接调用当前`dispatch`，检查真实JSON变化；非新增项目单元测试，未写入原tests。详见下表。 |
| 额外隔离正向保护探针 | **4项通过** | 正常采购+重复完成、未授权同步与重复同步、库存不足整体回滚、取消旧任务禁出库。 |

当前测试文件：`tests/mock.test.ts`、`tests/oms.test.ts`、`tests/channels.test.ts`、`tests/platform-auth.test.ts`、`tests/workspaces.test.ts`，平台条件由`tests/platform-fixtures.ts`准备。旧多渠道测试会先将原平台配置就绪，因此“所有平台同步测试通过”不能被理解成初始京东/抖音应用已经就绪。

额外探针结果摘录（每条重置隔离副本状态）：

| 探针 | 实际结果 |
| --- | --- |
| P0-01 差异+拦截后继续 | stageAfterRestore=verified；两个异常均resolved；未重拣复核直接出库，finalStatus=completed。 |
| P0-02 4010从12改5再完成 | inventoryIncrease=5；PO.inCount=5；ERP入库status=20且totalCount/items.count仍12。 |
| P0-03 另一商品重复SKU-001 | expectedSkuId=1；actualOmsSkuId=100227；同步仍新增成功。 |
| P0-04 删除待审单商品后审核 | erpProductExists=false；wmsItemExists=true；OMS=approved；ERP销售明细引用已删ID100227。 |
| P1-07 ERP改价/条码 | ERP售价999、条码AUDIT-NEW-BARCODE；WMS仍售价20、条码BC000001。 |
| P1-03 占用后盘亏 | 账面59、实盘5；执行拒绝“库存已被其他订单占用”；账面仍59。 |
| P1-02 取消+改数量同步 | 同步失败；OMS仍fulfilling，任务status0；pick被来源门禁阻断。 |
| 正常采购 | 入库3001审批后增库12、PO入库12、ERP入库status20；重复完成拒绝。 |
| 防重同步/未授权 | 京东初始未配不能同步；淘宝第一次[新增2,更新0,跳过2,失败1]，重复[0,0,4,1]，OMS只增加2。 |
| 数量边界 | 创建99999件出库草稿后执行库存不足；执行前后整份数据库JSON一致，无部分扣减。 |
| 取消旧任务 | 8002分配后取消，task.status=5；complete被拒绝。 |

探针脚本和日志只放临时目录，本文已记录复现输入和结果，不把临时文件作为交付必需依赖。

### 6.3 本次真实浏览器操作

使用真实内嵌浏览器加载上述当前生产构建，**不是happy-dom**。以下操作已执行：

| 范围 | 实际观察 |
| --- | --- |
| 供应链总览、31个静态业务页面 | 全部逐路由打开，标题正确、主体有内容。包含全部ERP12、WMS12、OMS6、设置1。逐页打开不等于逐按钮全验收。 |
| 人工预置订单8001 | 审核→分仓库存显示账面48/需求5→跳转WMS→按正确任务行进入作业→拣货→复核→出库→返回OMS完成；有ERP/WMS关联和事件记录。 |
| 8001刷新恢复 | 刷新后仍履约完成，关联单号和历史保留；ERP→OMS切换恢复上次详情，标签未混入其他工作台。 |
| To C | 9101淘宝同步2新增/2跳过/1失败；查看逐单结果及未知SKU失败原因；`TB-SHOP-1-001`审核→单仓分配→作业→完成，见3.2实际单号。 |
| To B | 已审`SO-202611-005`接入→待履约→分仓→拣货/复核/出库→OMS完成；ERP原单显示已出库14；见3.3。未在浏览器新建此ERP单。 |
| 未配置应用禁止授权 | 新增店铺选择京东→授权步骤；“开始授权”不可用。渠道京东/抖音行同步按钮禁用且原因明确。 |
| 教程和Logo资源 | 京东教程弹窗可打开；DOM中的四平台Logo与京东教程图片complete且naturalWidth>0。没有把教学图当官方截图。 |
| 前端角色 | 商家直接访问settings被回总览；切服务商后系统设置入口出现、开放平台列表可打开。 |
| 浏览器历史与刷新 | 订单同步←后退/前进→开放平台配置，标题与工作台正确；刷新设置页仍服务商角色和当前页。 |
| 控制台 | 本轮被检查页面/流程捕获的error日志为空。没有据此承诺所有未来操作零错误。 |

浏览器操作中曾因同页存在多个“作业处理”及结果抽屉遮挡，需按具体任务行/抽屉入口重新定位；这属于测试定位调整，未当作业务缺陷。真正观察到的产品问题是“前往WMS”URL带no但列表不回填过滤，已列P2。

### 6.4 文档和旧验收记录核对

- 已阅读当前`docs/01-业务模块清单.md`至`05-启动与技术说明.md`，并检查`docs/pages.json`、`docs/evidence/verification.json`、`ui-dom-check.json`、`restore-check.json`及现有测试源码。
- 旧记录是历史执行结果，不能替代当前验证：例如verification/restore记录为26测试，05正文为43测试，01仍写30页；本次实测为58测试、31静态页。01～05对旧手填店铺流程、所有初始店铺均可接入的描述也不再完全适用。
- 当前代码已存在`open-platform.ts`、`shop-auth.ts`、设置页、三步授权及门禁，**不能沿用“尚未开发开放平台配置/店铺授权”的旧结论**。
- 本次未因审计发现问题而修改01～05或自动回归，遵守只写本文的边界。

### 6.5 未验证范围及交付边界

- 没有执行每一旧表单全部字段组合、所有高级筛选、导出内容逐列核对、浏览器真实打印机/文件下载、多分辨率视觉、子目录静态托管及长时间localStorage容量压力。
- 授权成功/拒绝/取消/超时/失败、重新授权、停用解绑防重、应用代次变化及刷新迁移主要由本次通过的`platform-auth.test.ts`验证；浏览器本轮只对配置页面、角色门禁、不可授权、教程资源及已授权店铺同步做了实际操作，不宣称A～F全套浏览器验收。
- 没有重新验证各外部官方链接的最新内容；没有调用真实平台或物流、支付接口，也没有新增任何后端。没有重打ZIP或改项目README。
- 本次输出仅为审计结论和后续最小建议。报告中的缺口**没有被修复**，P0反例仍应视为当前版本限制；58项旧测试通过不改变这一结论。
- 交付前已对审计开始时记录的191个源码/资源/测试/脚本/配置文件逐一校验SHA-256，变化为0；已有docs文件与审计副本逐字比较也没有变化。项目中仅新增本文。购买项目提取来源另有114项哈希核对通过，两类哈希检查的对象不同。
