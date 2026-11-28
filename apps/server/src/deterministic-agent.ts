import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { AgentResult, AgentTask, WorldNode } from '@vibeos/shared';
import { localNoteFixture } from './local-note-fixture.js';
import { worldRoot } from './paths.js';

export const deterministicAgent = {
  async fulfill(task: AgentTask): Promise<AgentResult> {
    const success = { ok: true as const, capability: task.capability };
    // Leave pre-existing surfaces and non-root tasks on their normal paths.
    // The local demonstration models first launch of an installed placeholder,
    // not open-ended generation, search, or repair.
    const { intent, target } = task;
    if (intent.type !== 'open_surface' || intent.route !== '/') return success;
    if (!/^[a-zA-Z0-9_-]+$/.test(intent.appId) || resolve(target) !== resolve(worldRoot, 'apps', intent.appId)) return success;
    const manifest = join(target, 'node.json');
    if (!existsSync(manifest)) return success;
    const node = JSON.parse(readFileSync(manifest, 'utf8')) as WorldNode;
    if (node.id !== intent.appId || node.kind !== 'app' || node.status !== 'placeholder' || node.entry || node.surface) return success;

    const entry = 'deterministic-note.html';
    // Publish the entry before pointing the manifest to it; normal world loading
    // and the frame bridge take over from here.
    writeFileSync(join(target, entry), localNoteFixture(node.title));
    writeFileSync(manifest, JSON.stringify({ ...node, status: 'available', entry }, null, 2) + '\n');
    return { ...success, files: ['node.json', entry] };
  }
};
