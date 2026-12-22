#!/bin/bash
# Sends this folder's code to the Azure server and restarts it. Start the server first.
# The queue, history and sign-ins stay. The previous code is kept in ~/astra-previous.tar.gz.
set -euo pipefail
cd "$(dirname "$0")/.."
./deploy/idle.sh
./deploy/package.sh
./deploy/ssh.sh 'umask 077; cat >astra-update.tar.gz' <.data/astra-linux.tar.gz
./deploy/ssh.sh 'set -e
umask 077
tar czf astra-previous.tar.gz --exclude=./node_modules --exclude=./.data --exclude=./dist -C Astra .
cd Astra
tar xzf ../astra-update.tar.gz
ASTRA_REPO="$HOME/Fun_Learn" ./deploy/install.sh >/tmp/astra-update.log 2>&1 || { tail -20 /tmp/astra-update.log; exit 1; }
systemctl --user restart astra
for i in {1..20}; do
 if curl -fsS -o /dev/null -H "Authorization: Bearer $(cat .data/token)" http://127.0.0.1:4318/api; then echo "Server updated."; exit; fi
 sleep 1
done 2>/dev/null
echo "The server did not come back. Check: systemctl --user status astra"; exit 1'
