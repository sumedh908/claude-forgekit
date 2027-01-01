import { createServer } from 'node:http';
export function route(url) {
  if (url === '/health') return { code: 200, body: { status: 'ok' } };
  return url === '/' ? { code: 200, body: { name: 'shop' } } : { code: 404, body: { error: 'not found' } };
}
export const server = createServer((req, res) => {
  const { code, body } = route(req.url);
  res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(body));
});
if (process.argv[1].endsWith('server.mjs')) server.listen(process.env.PORT ?? 4599);
