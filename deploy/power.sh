#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
azcli(){
 docker run --rm -v astra-azure-cli:/root/.azure mcr.microsoft.com/azure-cli:latest az "$@"
}
sub=$(azcli account show --query id -o tsv) || { echo "Use Azure.command to sign in first"; exit 1; }
vm=(-g ASTRA -n astra-server --subscription "$sub")
case "$1" in
 start)
   plan=$(azcli rest -u "https://management.azure.com/subscriptions/$sub?api-version=2022-12-01" --query '[displayName,state,subscriptionPolicies.spendingLimit]' -o tsv)
   if [[ "$plan" != $'Azure for Students\nEnabled\nOn' ]];then echo 'Cannot verify student spending limit. Start cancelled.'; exit 1;fi
   echo 'Starting Azure using your student credits.'
   azcli vm start "${vm[@]}"
   docker start astra-link >/dev/null
   for i in {1..30};do
    if ./deploy/ssh.sh 'systemctl --user is-active --quiet astra';then
     exec ./Cloud.command
    fi
    sleep 3
   done
   echo 'Check VM status in Azure. It may still be running.'
   ;;
 stop)
   ./deploy/ssh.sh 'cd Astra && curl -fsS -H "Authorization: Bearer $(cat .data/token)" http://127.0.0.1:4318/api' |node -e '
    const jobs=JSON.parse(require("fs").readFileSync(0)).jobs
    if(jobs.some(j=>["Running","Queued","Waiting"].includes(j.status)))throw Error("There is unfinished work. Review the cloud queue before stopping.")'
   azcli vm deallocate "${vm[@]}"
   azcli vm show -d "${vm[@]}" --query powerState -o tsv
   ;;
 *) exit 1;;
esac
