#!/bin/bash
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.docker/bin:$PATH"
cd "$(dirname "$0")" || exit
for name in claude codex agy; do
 if [ "${1:-}" = missing ];then
   case "$name" in
    claude) cmd="claude auth status --json";;
    codex) cmd="codex login status";;
    agy) cmd="agy login --status";;
   esac
   if docker run --rm --cap-drop=ALL --security-opt=no-new-privileges -v "astra-$name:/home/node" astra-worker $cmd >/dev/null 2>&1;then
     echo "$name already signed in."
     continue
   fi
 fi
 echo "Astra • $name subscription sign-in. Press Enter to connect, or type skip."
 read -r choice || exit
 if [ "$choice" != skip ]; then
   if ./login.sh "$name";then
    if [ "$name" = claude ];then
     echo "Set up Claude's usage display in a new empty folder. Pick a theme, finish onboarding and trust only /tmp/astra-usage. Type /usage, then Esc and Ctrl+C twice to continue."
     read -r -p "Press Enter to open Claude, or type skip. " choice
     if [ "$choice" != skip ]; then
       docker run --rm -it --cap-drop=ALL --security-opt=no-new-privileges -v astra-claude:/home/node astra-worker bash -ec 'mkdir /tmp/astra-usage;cd /tmp/astra-usage;exec claude'
     fi
    fi
   else
    echo "Sign-in incomplete. You can retry with ./login.sh $name"
   fi
 fi
done
echo "Done. Astra checks for new connections every minute."
