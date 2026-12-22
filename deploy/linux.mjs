import { readFileSync } from 'node:fs'
import '../server.ts'
const pair = JSON.parse(readFileSync('.data/phone.json', 'utf8'))
if (!pair.name || !pair.user) throw Error('Owner required')
process.env.OWNER = pair.user
process.env.DOMAIN = pair.name
process.env.SECRET = readFileSync('.data/token', 'utf8').trim()
process.env.ASTRA_UPSTREAM = '127.0.0.1'
await import('../relay.mjs')
