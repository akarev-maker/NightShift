#!/bin/bash
set -eu
cd "$(dirname "$0")"
# Bundle Azure libraries and leave the Functions registration library intact.
stage=$(mktemp -d)
mkdir -p "$stage/src"
cp src/{client.js,index.html} "$stage/src/"
cp host.json "$stage"
echo '{"name":"nightshift","main":"src/index.cjs"}' > "$stage/package.json"
node_modules/.bin/esbuild src/index.js --platform=node --target=node22 --external:@azure/functions-core --bundle --outfile="$stage/src/index.cjs"
out="$PWD/../.data/controller.zip"
(cd "$stage";zip -qr "$out" .)
