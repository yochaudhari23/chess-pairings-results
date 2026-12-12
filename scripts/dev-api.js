// Local stand-in for the Worker: same handler, Node http server on :8787.
import http from 'node:http';
import { handle } from '../worker/index.js';

const port = Number(process.env.PORT ?? 8787);
const env = { ALLOWED_ORIGINS: process.env.ALLOWED_ORIGINS ?? 'http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173' };

http.createServer(async (req, res) => {
  const r = await handle(new Request(`http://localhost:${port}${req.url}`, { method: req.method, headers: req.headers }), env);
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
}).listen(port, () => console.log(`dev API on http://localhost:${port}`));
