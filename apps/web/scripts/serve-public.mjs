// One address for the built site and the backend, so a phone can use both
// through a single tunnel. /api and /yjs go to the Nest server; everything
// else is the built site, with index.html for app routes like /s/CODE/live.
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'

const PORT = Number(process.env.PORT || 5174)
const BACKEND_HOST = process.env.BACKEND_HOST || '127.0.0.1'
const BACKEND_PORT = Number(process.env.BACKEND_PORT || 3001)
const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist')

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
}

function isProxied(pathname) {
  return pathname === '/api' || pathname.startsWith('/api/') || pathname.startsWith('/yjs')
}

function proxy(req, res) {
  const headers = { ...req.headers, host: `${BACKEND_HOST}:${BACKEND_PORT}` }
  const upstream = http.request(
    {
      host: BACKEND_HOST,
      port: BACKEND_PORT,
      path: req.url,
      method: req.method,
      headers,
    },
    (upstreamRes) => {
      res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers)
      upstreamRes.pipe(res)
    },
  )
  upstream.on('error', () => {
    if (!res.headersSent) res.writeHead(502)
    res.end('Backend is not running.')
  })
  req.pipe(upstream)
}

const COMPRESSIBLE = new Set(['.html', '.js', '.css', '.json', '.svg'])
const cache = new Map()

// Built files are read once and gzipped once; hashed assets never change, so
// browsers may cache them for a long time.
function loadFile(file) {
  const stat = fs.statSync(file)
  const key = `${file}:${stat.mtimeMs}`
  let entry = cache.get(key)
  if (!entry) {
    const ext = path.extname(file)
    const raw = fs.readFileSync(file)
    entry = {
      type: TYPES[ext] || 'application/octet-stream',
      raw,
      gzip: COMPRESSIBLE.has(ext) ? zlib.gzipSync(raw, { level: 9 }) : null,
    }
    cache.set(key, entry)
  }
  return entry
}

function sendFile(req, res, file) {
  const entry = loadFile(file)
  const inBuild = file.includes(`${path.sep}assets${path.sep}`)
  const headers = {
    'content-type': entry.type,
    'cache-control': inBuild ? 'public, max-age=31536000, immutable' : 'no-cache',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'same-origin',
    vary: 'Accept-Encoding',
  }
  const acceptsGzip = /\bgzip\b/.test(req.headers['accept-encoding'] || '')
  if (entry.gzip && acceptsGzip) {
    headers['content-encoding'] = 'gzip'
    headers['content-length'] = entry.gzip.length
    res.writeHead(200, headers)
    res.end(entry.gzip)
  } else {
    headers['content-length'] = entry.raw.length
    res.writeHead(200, headers)
    res.end(entry.raw)
  }
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost')
  if (isProxied(url.pathname)) {
    proxy(req, res)
    return
  }

  let pathname
  try {
    pathname = decodeURIComponent(url.pathname)
  } catch {
    res.writeHead(400)
    res.end('Bad request')
    return
  }

  const requested = path.resolve(dist, pathname.replace(/^\/+/, ''))
  if (requested !== dist && !requested.startsWith(`${dist}${path.sep}`)) {
    res.writeHead(403)
    res.end()
    return
  }

  if (pathname.startsWith('/assets/') && !(fs.existsSync(requested) && fs.statSync(requested).isFile())) {
    res.writeHead(404)
    res.end('Not found')
    return
  }

  const file = fs.existsSync(requested) && fs.statSync(requested).isFile()
    ? requested
    : fs.existsSync(path.join(requested, 'index.html'))
      ? path.join(requested, 'index.html')
      : path.join(dist, 'index.html')

  if (!fs.existsSync(file)) {
    res.writeHead(404)
    res.end('Build the site first: npm run build')
    return
  }
  sendFile(req, res, file)
})

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url ?? '/', 'http://localhost')
  if (!isProxied(url.pathname)) {
    socket.destroy()
    return
  }
  let upstreamSocket = null
  const teardown = () => {
    socket.destroy()
    upstreamSocket?.destroy()
  }
  socket.on('error', teardown)
  const upstream = http.request({
    host: BACKEND_HOST,
    port: BACKEND_PORT,
    path: req.url,
    method: req.method,
    headers: { ...req.headers, host: `${BACKEND_HOST}:${BACKEND_PORT}` },
  })
  upstream.on('upgrade', (upstreamRes, upSocket, upstreamHead) => {
    upstreamSocket = upSocket
    upSocket.on('error', teardown)
    socket.on('close', teardown)
    upSocket.on('close', teardown)
    const lines = [`HTTP/1.1 ${upstreamRes.statusCode} ${upstreamRes.statusMessage}`]
    for (const [key, value] of Object.entries(upstreamRes.headers)) {
      const values = Array.isArray(value) ? value : [value]
      for (const item of values) if (item) lines.push(`${key}: ${item}`)
    }
    socket.write(`${lines.join('\r\n')}\r\n\r\n`)
    if (upstreamHead.length) socket.write(upstreamHead)
    if (head.length) upSocket.write(head)
    upSocket.pipe(socket)
    socket.pipe(upSocket)
  })
  upstream.on('response', (upstreamRes) => {
    upstreamRes.resume()
    socket.write(
      `HTTP/1.1 ${upstreamRes.statusCode ?? 502} ${upstreamRes.statusMessage ?? 'Bad Gateway'}\r\nConnection: close\r\n\r\n`,
    )
    teardown()
  })
  upstream.on('error', teardown)
  upstream.end()
})

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Public site on http://0.0.0.0:${PORT} (API and live sync included)`)
})
