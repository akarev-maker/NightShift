#!/bin/bash
# Lets the Azure server save finished tasks to one branch of one GitHub repository.
# Uses a deploy key: it works only for that repository, is created on the server and never leaves it.
# Undo: delete "Nightshift server" under the repository's Settings > Deploy keys.
set -euo pipefail
cd "$(dirname "$0")/.."
repo=${1:?Usage: ./deploy/github.sh owner/repository base-branch}
base=${2:?Usage: ./deploy/github.sh owner/repository base-branch}
[[ "$repo" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ && "$base" =~ ^[A-Za-z0-9_./-]+$ ]] || { echo 'Check the repository and branch names.'; exit 1; }
./deploy/idle.sh
host=$(gh api meta --jq '.ssh_keys[] | select(startswith("ssh-ed25519 "))')
key=$(./deploy/ssh.sh 'set -e; umask 077; mkdir -p .ssh; test -f .ssh/nightshift_github || ssh-keygen -q -t ed25519 -N "" -C nightshift -f .ssh/nightshift_github; cat .ssh/nightshift_github.pub')
[[ "$host" == ssh-ed25519\ * && "$key" == ssh-ed25519\ * ]]
if ! gh api "repos/$repo/keys" --jq '.[].key' | grep -qF "$(cut -d' ' -f1,2 <<<"$key")"; then
  gh repo deploy-key add - --repo "$repo" --allow-write --title 'Nightshift server' <<<"$key"
fi
./deploy/ssh.sh bash -s -- "$repo" "$base" "$host" <deploy/github-remote.sh
