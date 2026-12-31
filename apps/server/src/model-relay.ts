import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer, request, type IncomingMessage } from 'node:http';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { buffer } from 'node:stream/consumers';
import { pipeline } from 'node:stream/promises';
import { setTimeout as sleep } from 'node:timers/promises';

const endpoints: string[] = [];
const idleMs = 2 * 60 * 60 * 1000;
export { workerModel } from '@vibeos/shared';

function credential() {
  const token = process.env.VIBEOS_MODEL_TOKEN?.trim() ||
    readFileSync(join(homedir(), '.config/vibeos/model-token'), 'utf8').trim();
  if (!token) throw new Error('Missing VIBEOS_MODEL_TOKEN');
  return token;
}

export function retryDelay(round: number) {
  return Math.floor(Math.min(60_000, 1000 * 2 ** Math.min(round, 6)) * (0.5 + Math.random() / 2));
}

// Keep the credential in the host. Only the ephemeral loopback path reaches Codex.
export async function startRelay(token = credential(), bases = endpoints, delay = retryDelay) {
  if (!bases.length) throw new Error('No authorized model deployment configured in the public demo.');
  const path = '/' + randomUUID() + '/v1';
  let preferred = 0;
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== path + '/responses') {
      res.writeHead(404).end();
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    res.on('close', () => controller.abort());
    try {
      const body = await buffer(req);
      const key = randomUUID();
      let index = preferred;
      for (let attempt = 0; !signal.aborted; attempt++) {
        const response = await new Promise<IncomingMessage | undefined>((resolve, reject) => {
          const upstream = request(bases[index] + '/responses', {
            method: 'POST', signal, headers: {
              authorization: 'Bearer ' + token, 'content-type': 'application/json',
              'content-length': body.length, 'idempotency-key': key
            }
          }, resolve);
          upstream.setTimeout(idleMs, () => upstream.destroy(Object.assign(new Error('idle'), { code: 'ETIMEDOUT' })));
          upstream.on('error', (error: NodeJS.ErrnoException) => {
            if (['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ENETUNREACH', 'EHOSTUNREACH', 'EPIPE', 'EAI_AGAIN'].includes(error.code ?? '')) resolve(undefined);
            else reject(error);
          });
          upstream.end(body);
        });
        const code = response?.statusCode ?? 503;
        if (response && ![408, 425, 429, 500, 502, 503, 504].includes(code)) {
          preferred = index;
          res.writeHead(code, { 'content-type': response.headers['content-type'] ?? 'application/json' });
          // Never replay a stream once handed to the client.
          await pipeline(response, res);
          return;
        }
        response?.destroy();
        index = (index + 1) % bases.length;
        if ((attempt + 1) % bases.length === 0)
          await sleep(delay(Math.floor(attempt / bases.length)), undefined, { signal });
      }
    } catch {
      if (res.headersSent) res.destroy();
      else res.writeHead(502).end('Model transport failed');
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing relay address');
  const url = 'http://127.0.0.1:' + address.port + path;
  const config = [
    'model_provider="vibeos"', 'model_providers.vibeos.name="VibeOS"',
    'model_providers.vibeos.base_url="' + url + '"', 'model_providers.vibeos.wire_api="responses"',
    'model_providers.vibeos.request_max_retries=0', 'model_providers.vibeos.stream_max_retries=0',
    'model_providers.vibeos.stream_idle_timeout_ms=' + (idleMs + 60_000)
  ];
  return { url, args: config.flatMap(value => ['-c', value]), close() { server.close(); server.closeAllConnections(); } };
}
