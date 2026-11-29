"""从独立前端生成完整源码交接包；不访问或修改原购买项目。"""
from pathlib import Path
import hashlib
import json
import re
import zipfile

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / 'exports' / 'SupplyChain_ERP_OMS_WMS_Review.zip'
ROOT_FILES = {
    'README.md', 'package.json', 'pnpm-lock.yaml', 'vite.config.ts',
    'index.html', 'dev.sh', '.gitignore',
}
DOC_FILES = {
    '01-业务模块清单.md', '02-业务流程与数据关系.md', '03-功能验收清单.md',
    '04-Mock数据说明.md', '05-启动与技术说明.md', 'pages.json', 'source-manifest.json',
}
REQUIRED = {
    'README.md', 'package.json', 'pnpm-lock.yaml', 'vite.config.ts', 'index.html',
    'dev.sh', 'src/main.ts', 'src/App.vue', 'src/router.ts',
    'src/config/workspaces.ts', 'src/mock/seed.ts', 'src/mock/engine.ts',
    'src/mock/oms.ts', 'src/views/oms/orders/Detail.vue',
    *('docs/' + name for name in DOC_FILES),
}


def include(path: Path) -> bool:
    parts = path.parts
    if any(part in {'node_modules', '.git', '.cache', 'dist', '__pycache__', '.DS_Store'} for part in parts):
        return False
    if path.name.startswith('.env') or path.suffix in {'.log', '.pyc', '.pem', '.key'}:
        return False
    if len(parts) == 1:
        return path.name in ROOT_FILES
    if parts[0] in {'src', 'public', 'tests'}:
        return True
    if parts[0] == 'scripts':
        # 原提取脚本依赖购买项目，不是恢复独立前端所必需。
        return path.name in {'check-ui.mjs', 'check_source.py', 'package_review.py'}
    if parts[0] == 'docs':
        return (len(parts) == 2 and path.name in DOC_FILES) or (len(parts) >= 3 and parts[1] in {'evidence', 'screenshots'})
    return False


def main():
    files = sorted(p for p in ROOT.rglob('*') if p.is_file() and include(p.relative_to(ROOT)))
    names = {p.relative_to(ROOT).as_posix() for p in files}
    missing = REQUIRED - names
    if missing:
        raise SystemExit('缺少必要文件：' + str(sorted(missing)))
    pages = json.loads((ROOT / 'docs/pages.json').read_text())
    for page in pages:
        if f"src/views/{page['view']}/index.vue" not in names:
            raise SystemExit('路由页面未纳入：' + page['path'])
    # 只检查高置信度凭据形状；绝不把匹配内容输出到日志。
    pattern = re.compile(rb'-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{30,}|sk-proj-[A-Za-z0-9_-]{30,}')
    for file in files:
        if pattern.search(file.read_bytes()):
            raise SystemExit('发现疑似真实凭据，请检查：' + str(file.relative_to(ROOT)))
    OUTPUT.parent.mkdir(exist_ok=True)
    with zipfile.ZipFile(OUTPUT, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for file in files:
            archive.write(file, 'supply-chain-frontend-demo/' + file.relative_to(ROOT).as_posix())
    with zipfile.ZipFile(OUTPUT) as archive:
        if archive.testzip() is not None:
            raise SystemExit('ZIP完整性检查失败')
        if len(archive.namelist()) != len(files):
            raise SystemExit('ZIP条目数异常')
    report = {
        'archive': OUTPUT.name,
        'files': len(files),
        'sizeBytes': OUTPUT.stat().st_size,
        'sha256': hashlib.sha256(OUTPUT.read_bytes()).hexdigest(),
        'staticPages': len(pages),
        'pagesByModule': {module: sum(p['module'] == module for p in pages) for module in ['ERP', 'OMS', 'WMS']},
        'dynamicOrderDetail': True,
        'requiredFilesPresent': True,
        'crcCheckPassed': True,
        'excluded': ['node_modules', '.git', 'dist', 'caches', 'logs', 'environment files', 'historical docs', 'original ERP'],
    }
    (OUTPUT.parent / 'package-check.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps(report, ensure_ascii=False, indent=2))
    print(str(OUTPUT))


if __name__ == '__main__':
    main()
