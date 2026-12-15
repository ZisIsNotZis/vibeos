import { cpSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../', import.meta.url));
const workspace = resolve(process.env.VIBEOS_DEMO_DIR || join(root, '.tmp/orbit'));
const world = join(workspace, 'world');
mkdirSync(workspace, { recursive: true });
if (!existsSync(world)) cpSync(join(root, 'world/apps'), join(world, 'apps'), { recursive: true });

const host = '127.0.0.1';
const port = 39187;
Object.assign(process.env, {
  VIBEOS_HOST: host, VIBEOS_PORT: String(port), VIBEOS_AGENT_MODE: 'deterministic',
  VIBEOS_WORLD_ROOT: world, VIBEOS_STATE_FILE: join(workspace, 'state.json'),
  VIBEOS_JOBS_ROOT: join(workspace, 'jobs'),
  VITE_VIBEOS_HTTP: 'http://' + host + ':' + port,
  VITE_VIBEOS_SOCKET: 'ws://' + host + ':' + port,
  VITE_DESKTOP_INTRO: readFileSync(join(root, 'world/templates/journal/intro.json'), 'utf8')
});
await import('../apps/server/dist/index.js');
const web = await createServer({
  root: join(root, 'apps/web'),
  server: { host, port: 35173, strictPort: true, watch: { ignored: ['**/.tmp/**'] } }
});
await web.listen();
console.log('Orbit · offline demo · saved in', workspace);
web.printUrls();
