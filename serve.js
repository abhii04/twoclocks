import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname } from 'node:path'

const files = new Set([
  '/index.html', '/style.css',
  ...['app', 'worker', 'plot', 'align', 'features', 'fft', 'resample', 'render', 'wav'].map((name) => `/src/${name}.js`),
])
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript' }
const port = Number(process.env.PORT) || 8080

createServer(async (request, response) => {
  const path = request.url === '/' ? '/index.html' : request.url
  if (!files.has(path)) {
    response.writeHead(404).end('Not found')
    return
  }
  const body = await readFile(new URL(`.${path}`, import.meta.url))
  response.writeHead(200, { 'content-type': `${types[extname(path)]}; charset=utf-8` }).end(body)
}).listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}`))
