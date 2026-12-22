#!/bin/bash
# Wakes the server if it is asleep and opens the dashboard.
set -eu
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.docker/bin:$PATH"
cd "$(dirname "$0")"
node --input-type=module <<'JS'
import { readFileSync } from 'node:fs'
const { url, owner } = JSON.parse(readFileSync('.data/power.json'))
const ask = async (action) => {
  const r = await fetch(url + '/power', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + owner, 'Content-Type': 'application/json' },
    body: JSON.stringify({ action }),
  })
  const result = r.ok ? await r.json() : { error: 'Could not reach Azure.' }
  if (result.error) {
    console.log(result.error)
    process.exit(1)
  }
  return result
}
let state = await ask('wake')
if (!state.online) console.log('Waking the server. This takes a minute or two.')
while (!state.online) {
  await new Promise((r) => setTimeout(r, 5000))
  state = await ask('status')
}
JS
exec ./Cloud.command
