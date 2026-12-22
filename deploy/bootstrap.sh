#!/bin/bash
set -eu
export DEBIAN_FRONTEND=noninteractive
. /etc/os-release
test "$VERSION_CODENAME" = noble
curl -fsSL https://pkgs.tailscale.com/stable/ubuntu/noble.noarmor.gpg -o /usr/share/keyrings/tailscale-archive-keyring.gpg
curl -fsSL https://pkgs.tailscale.com/stable/ubuntu/noble.tailscale-keyring.list -o /etc/apt/sources.list.d/tailscale.list
apt-get -o DPkg::Lock::Timeout=180 update -qq
apt-get -o DPkg::Lock::Timeout=180 install -y -qq tailscale docker.io git xz-utils libatomic1 >/dev/null
systemctl enable --now docker tailscaled
usermod -aG docker astraadmin
loginctl enable-linger astraadmin
if ! command -v node >/dev/null; then
  cd "$(mktemp -d)"
  url=https://nodejs.org/dist/latest-v26.x
  curl -fsSLO "$url/SHASUMS256.txt"
  file=$(awk '/linux-x64.tar.xz$/{print $2}' SHASUMS256.txt)
  curl -fsSLO "$url/$file"
  grep " $file$" SHASUMS256.txt | sha256sum -c -
  tar -xJf "$file" -C /usr/local --strip-components=1
fi
node -v
docker --version
cat /etc/ssh/ssh_host_ed25519_key.pub
timeout 10 tailscale up --hostname=astra-cloud --accept-dns=false || test $? = 124
