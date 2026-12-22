#!/bin/bash
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.docker/bin:$PATH"
cd "$(dirname "$0")" || exit
echo 'Sign in promptly when the Tailscale URL appears. Use the same account on your phone. Keep this window open until it finishes.'
./phone.sh
