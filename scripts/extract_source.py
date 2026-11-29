"""只读提取原项目依赖闭包；不覆盖已适配的文件。来源及哈希供核对。"""
from pathlib import Path
import hashlib, json, re, shutil

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT.parent / 'ERP/qingzhou-ui-admin-vue3'
SRC = SOURCE / 'src'
PAGES = [
 ('ERP','业务概览','erp/home'),
 ('ERP','产品资料','erp/product/product'),('ERP','产品分类','erp/product/category'),
 ('ERP','计量单位','erp/product/unit'),('ERP','供应商管理','erp/purchase/supplier'),
 ('ERP','采购订单','erp/purchase/order'),('ERP','采购入库','erp/purchase/in'),
 ('ERP','客户资料','erp/sale/customer'),('ERP','销售订单','erp/sale/order'),
 ('ERP','仓库资料','erp/stock/warehouse'),('ERP','库存查询','erp/stock/stock'),
 ('ERP','库存流水','erp/stock/record'),
 ('WMS','仓储工作台','wms/home'),('WMS','仓库管理','wms/md/warehouse'),
 ('WMS','商品与规格','wms/md/item'),('WMS','商品分类','wms/md/item/category'),
 ('WMS','商品品牌','wms/md/item/brand'),('WMS','往来企业','wms/md/merchant'),
 ('WMS','入库管理','wms/order/receipt'),('WMS','出库管理','wms/order/shipment'),
 ('WMS','移库管理','wms/order/movement'),('WMS','库存盘点','wms/order/check'),
 ('WMS','库存统计','wms/inventory/index'),('WMS','库存记录','wms/inventory/history')
]
OVERRIDES = {'config/axios', 'api/system/user', 'views/system/user/components/UserSelectV2.vue'}
seeds = [SRC/f'views/{path}/index.vue' for _,_,path in PAGES]
seeds += [SRC/p for p in [
 'components/ContentWrap/src/ContentWrap.vue','components/Dialog/src/Dialog.vue',
 'components/Pagination/index.vue','components/Card/index.ts',
 'utils/index.ts','utils/is.ts','utils/color.ts','utils/tree.ts','utils/constants.ts',
 'utils/formatTime.ts','utils/propTypes.ts']]
seen = set()
def resolve(path):
 for p in [path,Path(str(path)+'.ts'),Path(str(path)+'.vue'),path/'index.ts',path/'index.vue']:
  if p.is_file(): return p
def visit(p):
 if p in seen: return
 seen.add(p)
 for name in re.findall(r'''(?:from\s*|import\s*\()['"]([^'"]+)['"]''', p.read_text()):
  if name.startswith('@/'):
   if name[2:] in OVERRIDES or name[2:].startswith(('utils/dict','utils/download','hooks/','store/')): continue
   target=resolve(SRC/name[2:])
  elif name.startswith('.'): target=resolve(p.parent/name)
  else: continue
  if target: visit(target)
for p in seeds: visit(p)
manifest=[]
for p in sorted(seen):
 rel=p.relative_to(SRC); dest=ROOT/'src'/rel
 dest.parent.mkdir(parents=True,exist_ok=True)
 if not dest.exists(): shutil.copyfile(p,dest)
 manifest.append({'source':str(p.relative_to(ROOT.parent)),'target':str(dest.relative_to(ROOT)),
                  'sourceSha256':hashlib.sha256(p.read_bytes()).hexdigest()})
(ROOT/'docs').mkdir(exist_ok=True)
(ROOT/'docs/source-manifest.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2))
(ROOT/'docs/pages.json').write_text(json.dumps([{'module':m,'title':n,'view':p,'path':'/'+p} for m,n,p in PAGES],ensure_ascii=False,indent=2))
print(f'已提取 {len(seen)} 个源文件，{len(PAGES)} 个一级业务页面；原目录只读。')
