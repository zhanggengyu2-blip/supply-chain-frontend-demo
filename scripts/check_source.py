from pathlib import Path
import hashlib,json
root=Path(__file__).resolve().parents[1]
entries=json.loads((root/'docs/source-manifest.json').read_text())
missing=[x['source'] for x in entries if not (root.parent/x['source']).is_file()]
changed=[x['source'] for x in entries if (root.parent/x['source']).is_file() and hashlib.sha256((root.parent/x['source']).read_bytes()).hexdigest()!=x['sourceSha256']]
if changed:raise SystemExit('原文件已变化：'+str(changed))
if missing:print(f'未执行完整原文件比对：缺少 {len(missing)} 个外部原始文件；独立前端运行不依赖原项目。')
else:print(f'通过：{len(entries)} 个已提取原文件哈希保持不变。')
