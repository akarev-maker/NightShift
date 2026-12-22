#!/bin/bash
set -eu
cd "$(dirname "$0")"
umask 077
mkdir -p .data
if ! docker inspect astra-link >/dev/null 2>&1; then
  docker create --name astra-link --cap-drop=ALL -v astra-link-state:/var/lib/tailscale \
    -e TS_STATE_DIR=/var/lib/tailscale -e TS_USERSPACE=true -e TS_HOSTNAME=astra-mac \
    -e TS_AUTH_ONCE=true tailscale/tailscale:stable >/dev/null
fi
for attempt in 1 2; do
  docker start astra-link >/dev/null
  for i in {1..32}; do
    status=$(docker exec astra-link tailscale status --json 2>/dev/null || true)
    if [ -n "$status" ] && echo "$status" | node -e '
      const s=JSON.parse(require("fs").readFileSync(0))
      if(s.BackendState!=="Running")process.exit(1)
      const name=s.Self.DNSName.replace(/\.$/,""),user=s.User[s.Self.UserID]?.LoginName
      if(!name||!user)process.exit(1)
      require("fs").writeFileSync(".data/phone.json",JSON.stringify({name,user}),{mode:0o600})'; then
      paired=yes
      break 2
    fi
    if [ "$i" = 3 ] && [ -n "$status" ]; then
      link=$(echo "$status" | node -pe "JSON.parse(require('fs').readFileSync(0)).AuthURL")
      case "$link" in
        https://login.tailscale.com/*) echo "$link"; open "$link" ;;
      esac
    fi
    sleep 2
  done
done
if [ "${paired:-}" != yes ];then echo 'Sign-in timed out. Run Phone.command to retry.';exit 1;fi
export DOMAIN=$(node -p 'require("./.data/phone.json").name')
export OWNER=$(node -p 'require("./.data/phone.json").user')
export SECRET=$(cat .data/token)
test -n "$OWNER" && test -n "$DOMAIN" && test -n "$SECRET" || exit 1
docker rm -f astra-relay >/dev/null 2>&1 || true
docker run -d --name astra-relay --network container:astra-link --user node --cap-drop=ALL --read-only \
 -e OWNER -e DOMAIN -e SECRET node:26 node --input-type=module -e "$(cat relay.mjs)"
docker exec astra-link tailscale serve --bg 8080
