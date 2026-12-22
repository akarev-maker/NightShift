// Stands in for Apple's or Google's push service and for one device that can read its messages.
import { execFileSync } from 'node:child_process'
import { createECDH, randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { decrypt } from 'http_ece'
export async function pushService() {
  const dir = mkdtempSync(join(tmpdir(), 'nightshift-push-')),
    key = join(dir, 'key.pem'),
    cert = join(dir, 'cert.pem')
  execFileSync(
    'openssl',
    `req -x509 -newkey rsa:2048 -nodes -keyout ${key} -out ${cert} -days 2 -subj /CN=127.0.0.1 -addext subjectAltName=IP:127.0.0.1`.split(
      ' ',
    ),
    { stdio: 'ignore' },
  )
  const device = createECDH('prime256v1'),
    auth = randomBytes(16)
  device.generateKeys()
  const service = { messages: [], gone: false, requests: 0 }
  const server = createServer({ key: readFileSync(key), cert: readFileSync(cert) }, async (req, res) => {
    const body = []
    for await (const chunk of req) body.push(chunk)
    service.requests++
    if (service.gone) return res.writeHead(410).end()
    const text = decrypt(Buffer.concat(body), {
      version: 'aes128gcm',
      privateKey: device,
      authSecret: auth.toString('base64url'),
    })
    service.messages.push(JSON.parse(text))
    res.writeHead(201).end()
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  service.env = { NODE_EXTRA_CA_CERTS: cert }
  service.subscription = {
    endpoint: `https://127.0.0.1:${server.address().port}/device`,
    keys: { p256dh: device.getPublicKey('base64url'), auth: auth.toString('base64url') },
  }
  service.close = () => {
    server.close()
    server.closeAllConnections()
    rmSync(dir, { recursive: true, force: true })
  }
  return service
}
