#!/usr/bin/env bash
# Run on the Ubuntu host as the non-root owner with Node 26, Docker, Git and Tailscale installed.
set -euo pipefail
cd "$(dirname "$0")/.."
[[ $(uname -s) == Linux && $UID != 0 ]] || { echo "Run as the Linux service user";exit 1; }
test "$(node -p 'process.versions.node.split(".")[0]')" -ge 26
command -v tailscale >/dev/null
docker info >/dev/null
: "${ASTRA_REPO:?Set ASTRA_REPO to the trusted Git checkout}"
repo=$(git -C "$ASTRA_REPO" rev-parse --show-toplevel)
git -C "$repo" rev-parse --verify HEAD
[[ "$repo$PWD" =~ ^[[:alnum:]_./-]+$ ]] || { echo 'Choose simple paths without spaces'; exit 1; }
umask 077
mkdir -p .data
npm ci
npm run build
docker image inspect astra-worker >/dev/null 2>&1 || docker build -t astra-worker .
node --test tests/*.test.ts
node tests/handoff.mjs
tailscale status --json | node -e '
const s=JSON.parse(require("fs").readFileSync(0))
if(s.BackendState!=="Running")throw Error("Connect Tailscale first")
const name=s.Self.DNSName.replace(/\.$/,""),user=s.User[s.Self.UserID]?.LoginName
if(!name||!user)throw Error("Use a personal Tailscale device")
require("fs").writeFileSync(".data/phone.json",JSON.stringify({name,user}))'
mkdir -p "$HOME/.config/systemd/user"
cat >"$HOME/.config/systemd/user/astra.service" <<UNIT
[Unit]
Description=Astra private queue
After=network-online.target
[Service]
Type=simple
WorkingDirectory=$PWD
Environment=PORT=4318
$(if test -f .data/power.json; then echo Environment=ASTRA_POWER=1;fi)
Environment=ASTRA_REPO=$repo
Environment=PATH=$(dirname "$(command -v node)"):/usr/local/bin:/usr/bin:/bin
ExecStart=$(command -v node) deploy/linux.mjs
Restart=on-failure
RestartSec=10
UMask=0077
[Install]
WantedBy=default.target
UNIT
systemctl --user daemon-reload
systemctl --user enable --now astra
systemctl --user status astra --no-pager
echo 'Enable lingering for this service user before disconnecting. Configure Tailscale Serve to proxy to localhost:8080.'
