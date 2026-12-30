// 화면을 내 컴퓨터에서 열어 보는 작은 서버. 사용법: npm start  →  http://localhost:5173
import { createReadStream, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize } from 'node:path'
const root = join(import.meta.dirname, '..'), port = +(process.env.PORT ?? 5173)
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2', '.txt': 'text/plain' }
createServer((req, res) => {
  try {
    const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)), file = join(root, path === '/' ? 'index.html' : path)
    if (!types[extname(file)] || !statSync(file).isFile()) throw 0
    res.writeHead(200, { 'content-type': types[extname(file)] + (extname(file) === '.woff2' ? '' : '; charset=utf-8'), 'cache-control': 'no-store' })
    createReadStream(file).pipe(res)
  } catch { res.writeHead(404).end() }
}).listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}`))
