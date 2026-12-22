# Runs on the server, sent there by github.sh.
set -euo pipefail
umask 077
repo=$1 base=$2
shift 2
echo "github.com $*" >"$HOME/.ssh/nightshift_known_hosts"
cd "$HOME/Fun_Learn"
url=${NIGHTSHIFT_TEST_URL:-git@github.com:$repo.git}
git remote add origin "$url" 2>/dev/null || git remote set-url origin "$url"
git config core.sshCommand "ssh -i $HOME/.ssh/nightshift_github -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=15 -o StrictHostKeyChecking=yes -o UserKnownHostsFile=$HOME/.ssh/nightshift_known_hosts"
if [ -f .git/shallow ]; then git fetch --quiet --unshallow origin '+refs/heads/*:refs/remotes/origin/*'; fi
git fetch --quiet --prune origin '+refs/heads/*:refs/remotes/origin/*'
git rev-parse --quiet --verify "refs/remotes/origin/$base" >/dev/null || { echo "GitHub has no branch named $base."; exit 1; }
printf '{"base":"%s","branch":"nightshift","web":"https://github.com/%s"}\n' "$base" "$repo" >"$HOME/Astra/.data/github.json"
systemctl --user restart astra
echo "Connected. Finished tasks will be added to the nightshift branch of $repo."
