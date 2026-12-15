import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type RequestListener } from 'node:http';
import { text } from 'node:stream/consumers';
import test, { type TestContext } from 'node:test';
import { retryDelay, startRelay } from './model-relay.js';

async function fixture(t: TestContext, handler: RequestListener) {
  const server = createServer(handler);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.close(); server.closeAllConnections(); });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  return 'http://127.0.0.1:' + address.port;
}

test('disconnect and overload rotate endpoints, back off and preserve one request identity', { timeout: 5000 }, async t => {
  const seen: unknown[] = [];
  const rounds: number[] = [];
  const handler: RequestListener = async (req, res) => {
    seen.push([req.url, req.headers.authorization, req.headers['idempotency-key'], await text(req)]);
    if (seen.length === 1) req.socket.destroy();
    else if (seen.length === 2) res.writeHead(503).end();
    else res.writeHead(200, { 'content-type': 'text/event-stream' }).end('data: OK\n\n');
  };
  const base = await fixture(t, handler);
  const relay = await startRelay('fixture', [base + '/a', base + '/b'], round => { rounds.push(round); return 1; });
  t.after(relay.close);
  const response = await fetch(relay.url + '/responses', { method: 'POST', body: 'sample' });
  assert.equal(await response.text(), 'data: OK\n\n');
  assert.deepEqual(rounds, [0]);
  const key = (seen[0] as string[])[2];
  assert.ok(key);
  assert.deepEqual(seen, ['a','b','a'].map(x => ['/' + x + '/responses', 'Bearer fixture', key, 'sample']));
  for (const round of [0, 1, 5, 10, 10000]) {
    const cap = Math.min(60_000, 1000 * 2 ** round);
    const ms = retryDelay(round);
    assert.ok(ms >= cap / 2 && ms <= cap);
  }
});

test('unauthorized requests fail immediately and other paths never reach the provider', async t => {
  let count = 0;
  const base = await fixture(t, (_, res) => { count++; res.writeHead(401).end('denied'); });
  const relay = await startRelay('fixture', [base]);
  t.after(relay.close);
  const post = { method: 'POST' };
  assert.equal((await fetch(relay.url + '/other', post)).status, 404);
  assert.equal((await fetch(relay.url + '/responses', post)).status, 401);
  assert.equal(count, 1);
});
