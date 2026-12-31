import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { createRequire } from 'node:module';
const root = resolve(import.meta.dirname);
const source = root;
const modelBase = new URL(process.env.VIBEOS_MODEL_BASE_URL || 'about:blank');
if (!['http:', 'https:'].includes(modelBase.protocol) || modelBase.username || modelBase.password || modelBase.search || modelBase.hash) {
  throw new Error('Provide an authorized VIBEOS_MODEL_BASE_URL without credentials, query or fragment.');
}
const require = createRequire(join(source, 'package.json'));
const { createServer } = require('vite');
const trial = join(root, 'trial');
const world = join(trial, 'world');
const resume = process.argv.includes('--resume');
const host = '127.0.0.1', serverPort = 36351, webPort = 36352;
for (const port of [serverPort, webPort]) {
  const probe = await import('node:net').then(({ createServer }) => new Promise(resolveProbe => { const server = createServer(); server.once('error', () => resolveProbe(false)); server.listen(port, host, () => server.close(() => resolveProbe(true))); }));
  if (!probe) throw new Error(`Candidate port ${port} is already in use. Refusing to connect to another process.`);
}
if (existsSync(world)) {
  if (!resume || !existsSync(join(trial, '.vibeos-v5-owned'))) throw new Error(`Existing world is preserved. Use --resume only for this candidate-owned world: ${world}`);
} else {
  if (resume) throw new Error(`Cannot resume because the candidate world is missing: ${world}`);
  mkdirSync(world, { recursive: true });
  cpSync(join(source, 'world/apps'), join(world, 'apps'), { recursive: true });
  writeFileSync(join(trial, '.vibeos-v5-owned'), 'candidate-owned V5 experiment world\n');
}
Object.assign(process.env, { VIBEOS_HOST: host, VIBEOS_PORT: String(serverPort), VIBEOS_AGENT_MODE: 'responses-file-only', VIBEOS_WORLD_ROOT: world, VIBEOS_STATE_FILE: join(trial, 'state.json'), VIBEOS_JOBS_ROOT: join(trial, 'jobs'), VITE_VIBEOS_HTTP: `http://${host}:${serverPort}`, VITE_VIBEOS_SOCKET: `ws://${host}:${serverPort}`, VITE_DESKTOP_INTRO: readFileSync(join(source, 'world/templates/journal/intro.json'), 'utf8') });
await import(join(source, 'apps/server/dist/index.js'));
const web = await createServer({ root: join(source, 'apps/web'), server: { host, port: webPort, strictPort: true, watch: { ignored: ['**/.tmp/**'] } } });
await web.listen();
console.log(`VibeOS V5 experiment ready at http://${host}:${webPort} (server ${serverPort})`);
const stop = async () => { await web.close(); process.exit(0); };
process.once('SIGINT', stop); process.once('SIGTERM', stop);
