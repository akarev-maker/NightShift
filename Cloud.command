#!/bin/bash
set -eu
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.docker/bin:$PATH"
cd "$(dirname "$0")"
echo "Keep this window open while browsing. Closing it leaves your Azure worker running."
if lsof -nP -iTCP:4318 -sTCP:LISTEN >/dev/null; then echo "Port 4318 already in use. Check for another Cloud window."; exit 1;fi
./deploy/ssh.sh -o ExitOnForwardFailure=yes -N -L 127.0.0.1:4318:127.0.0.1:4318 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
key=$(./deploy/ssh.sh 'cat Astra/.data/token')
for i in {1..20};do
 if kill -0 "$pid" && curl -fsS -H "Authorization: Bearer $key" http://127.0.0.1:4318/api >/dev/null; then
  open "http://127.0.0.1:4318/#$key"
  wait "$pid"
  exit
 fi
 sleep 1
done
echo 'Could not reach Astra. Check Azure VM status and Docker Desktop.'
