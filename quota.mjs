// Run inside the Codex container. Only the public model IDs and window data leave this process.
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
const cli = spawn('codex', ['app-server'], { stdio: ['pipe', 'pipe', 'ignore'] })
const result = {}
const send = (method, params, id) => cli.stdin.write(JSON.stringify({ id, method, params }) + '\n')
const end = () => {
  console.log(JSON.stringify(result))
  cli.kill()
  process.exit()
}
setTimeout(end, 12000)
send('initialize', { clientInfo: { name: 'astra', title: 'Astra', version: '1.0' } }, 1)
createInterface({ input: cli.stdout }).on('line', (line) => {
  let msg
  try {
    msg = JSON.parse(line)
  } catch {
    return
  }
  switch (msg.id) {
    case 1:
      send('initialized', {})
      send('account/rateLimits/read', {}, 2)
      send('model/list', {}, 3)
      break
    case 2:
      result.limits = msg.result?.rateLimits || null
      break
    case 3:
      result.efforts = {}
      for (const m of msg.result?.data || []) {
        const list = m.supportedReasoningEfforts?.map((e) => e.reasoningEffort)
        if (list?.length) {
          result.efforts[m.model || m.id] = list
          if (m.isDefault) result.efforts.default = list
        }
      }
      result.models = msg.result?.data?.map((m) => m.model || m.id) || []
      break
  }
  if (result.models && result.limits !== undefined) end()
})
