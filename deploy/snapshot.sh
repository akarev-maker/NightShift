#!/bin/bash
# Initial import only. No local Git configuration, working files or parents.
set -euo pipefail
cd "$(dirname "$0")/.."
repo=${ASTRA_REPO:-$HOME/Documents/Projects/Fun_Learn}
ref=$(git -C "$repo" rev-parse HEAD)
[[ "$ref" =~ ^[a-f0-9]{40}$ ]]
if git -C "$repo" ls-tree -r --name-only "$ref" | grep -E '(^|/)(\.env|\.npmrc|saves/|.*\.pem$|.*\.key$|credentials|id_rsa)';then
 echo 'Review sensitive tracked files before importing.'
 exit 1
fi
{ echo "$ref"; git -C "$repo" rev-parse "$ref^{tree}"; git -C "$repo" ls-tree -r -t "$ref" | awk '{ print $3 }'; } |
 git -C "$repo" pack-objects --stdout |
 ./deploy/ssh.sh "set -e; mkdir Fun_Learn; cd Fun_Learn; git init -q -b snapshot; git index-pack --stdin; echo $ref >.git/shallow; git reset --hard $ref; git fsck --no-progress"
