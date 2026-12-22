#!/bin/bash
set -eu
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
cd "$(dirname "$0")"
node --input-type=module <<'JS'
import {readFileSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
const {url,owner}=JSON.parse(readFileSync('.data/power.json'))
const options={team:['claude','codex','agy'],models:{claude:'sonnet',codex:'default',agy:'gemini-helium-high'},qa:false}
execFileSync('open',[url+'/home#key='+owner+'&options='+encodeURIComponent(JSON.stringify(options))])
JS
