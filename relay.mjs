// Private loopback proxy inside the Tailscale network namespace.
import { createServer, request } from 'node:http'
createServer((req, res) => {
  if (req.headers['tailscale-user-login'] !== process.env.OWNER) {
    res.writeHead(403).end()
    return
  }
  const proxy = request(
    {
      hostname: process.env.ASTRA_UPSTREAM || 'host.docker.internal',
      port: Number(process.env.PORT || 4317),
      path: req.url,
      method: req.method,
      headers: { ...req.headers, host: process.env.DOMAIN, 'x-astra-link': process.env.SECRET },
    },
    (upstream) => {
      res.writeHead(upstream.statusCode, upstream.headers)
      upstream.pipe(res)
    },
  )
  proxy.on('error', () => res.writeHead(503).end('Astra is offline'))
  req.pipe(proxy)
}).listen(8080, '127.0.0.1')
