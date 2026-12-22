#!/bin/bash
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.docker/bin:$PATH"
cd "$(dirname "$0")" || exit
mkdir -p .data
if ! curl -fsS http://127.0.0.1:4317/ >/dev/null 2>&1; then
 nohup npm start >>.data/dashboard.log 2>&1 &
 sleep 1
fi
open "http://127.0.0.1:4317/#$(cat .data/token)"
