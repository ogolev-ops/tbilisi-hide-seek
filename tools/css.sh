#!/bin/sh
# Собрать lib/style.css: только те классы Tailwind, что встречаются в index.html.
# Запускать после каждого добавления или изменения таких классов. Нужен npm (пакет tailwindcss 3.4.17).
set -e
root=$(cd "$(dirname "$0")/.." && pwd); tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
cd "$tmp"; npm init -y >/dev/null; npm i --silent tailwindcss@3.4.17
printf '@tailwind base;\n@tailwind components;\n@tailwind utilities;\n' > in.css
echo "module.exports = { content: ['$root/index.html'] };" > c.js
npx tailwindcss -c c.js -i in.css -o "$root/lib/style.css" --minify
