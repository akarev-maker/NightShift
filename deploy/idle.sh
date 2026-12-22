#!/bin/bash
# Succeeds only when the Azure server is on and no task is running. Also holds it on for an hour.
set -euo pipefail
cd "$(dirname "$0")/.."
./deploy/ssh.sh 'cd Astra && key=$(cat .data/token) && url=http://127.0.0.1:4318 && curl -fsS -H "Authorization: Bearer $key" $url/api && curl -fsS -o /dev/null -H "Authorization: Bearer $key" -H "Origin: $url" -H "Content-Type: application/json" -d "{\"action\":\"keep\"}" $url/api' | node -e '
const { jobs } = JSON.parse(require("fs").readFileSync(0))
if (jobs.some((j) => j.status === "Running")) { console.error("A task is running. Try again when it finishes."); process.exit(1) }'
