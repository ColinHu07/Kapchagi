#!/bin/zsh
set -e
cd -- "$(dirname -- "$0")"
if [[ ! -f desktop/dist/index.html ]]; then
  npm run desktop:build
fi
exec ./node_modules/.bin/electron desktop/main.mjs
