#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p .data
umask 077
# Positive allowlist. Excludes all workspaces, private pairing information, tokens, and databases.
COPYFILE_DISABLE=1 tar czf .data/astra-linux.tar.gz .dockerignore Dockerfile README.md Connect.command login.sh package.json package-lock.json tsconfig.json index.html main.tsx Results.tsx CloudBar.tsx Bell.tsx Asleep.tsx style.css runner.ts push.ts github.ts power.ts powerView.ts claudeUsage.ts server.ts shared.ts scenery.ts quota.mjs preview.mjs relay.mjs public tests deploy
