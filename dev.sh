#!/bin/sh
set -eu
project_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
cd "$project_dir"
if command -v node >/dev/null 2>&1; then
  demo_node=$(command -v node)
elif [ -x '/Applications/Cursor.app/Contents/Resources/app/resources/helpers/node' ]; then
  demo_node='/Applications/Cursor.app/Contents/Resources/app/resources/helpers/node'
else
  echo '需要 Node.js 22.18+，请安装后重新运行。'
  exit 1
fi
export PATH="$(dirname "$demo_node"):$PATH"
case "${1:-dev}" in
  dev) exec "$demo_node" node_modules/vite/bin/vite.js --host 127.0.0.1 --port 8790 --strictPort ;;
  build) exec "$demo_node" node_modules/vite/bin/vite.js build ;;
  preview) exec "$demo_node" node_modules/vite/bin/vite.js preview --host 127.0.0.1 --port 8790 --strictPort ;;
  test) exec "$demo_node" --experimental-strip-types --test tests/*.test.ts ;;
  *) echo '用法：./dev.sh [dev|build|preview|test]'; exit 1 ;;
esac
