import { chmodSync, cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = mkdtempSync(join(tmpdir(), 'vibeos-e2e-'));
process.on('exit', () => rmSync(root, { recursive: true, force: true }));
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => process.exit(0));

const source = resolve(import.meta.dirname, '../../../world');
const world = join(root, 'world');
cpSync(source, world, {
  recursive: true,
  filter: path => path !== join(source, '.jobs') && path !== join(source, '.runtime-state.json')
});
const worker = join(root, 'fixture-worker.mjs');
cpSync(resolve(import.meta.dirname, 'fixture-worker.mjs'), worker);
chmodSync(worker, 0o700);
Object.assign(process.env, {
  VIBEOS_AGENT_MODE: process.env.VIBEOS_AGENT_MODE === 'deterministic' ? 'deterministic' : 'fixture',
  VIBEOS_MODEL_TOKEN: 'fixture-only',
  CODEX_BIN: worker,
  VIBEOS_WORLD_ROOT: world,
  VIBEOS_STATE_FILE: join(root, 'state.json'),
  VIBEOS_JOBS_ROOT: join(root, 'jobs')
});
await import('../../server/dist/index.js');
