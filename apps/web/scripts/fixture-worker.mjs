#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const option = name => {
  const index = process.argv.indexOf(name);
  if (index < 0 || !process.argv[index + 1]) throw new Error(`Missing ${name}`);
  return process.argv[index + 1];
};
const jobRoot = option('--cd');
const resultFile = option('--output-last-message');
const order = JSON.parse(readFileSync(join(jobRoot, 'input/work-order.json'), 'utf8'));
const appRoot = join(jobRoot, 'output/app');

if (order.capability === 'app:identity') {
  const name = order.identity?.canonicalName ?? order.input?.name ?? order.target.appId;
  mkdirSync(appRoot, { recursive: true });
  writeFileSync(join(appRoot, 'node.json'), JSON.stringify({ id: order.target.appId, title: name, kind: 'app', status: 'placeholder', icon: 'icon.svg', children: [] }, null, 2) + '\n');
  writeFileSync(join(appRoot, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><path fill="#315c76" d="M8 14h48v36H8z"/><path fill="#f0c36a" d="M15 21h34v7H15zm0 13h23v7H15z"/></svg>\n');
} else if (order.capability.startsWith('surface:')) {
  const route = order.capability.slice(`surface:${order.target.appId}:`.length);
  if (route === '/') {
    const nodePath = join(appRoot, 'node.json');
    const node = JSON.parse(readFileSync(nodePath, 'utf8'));
    node.entry = 'index.html';
    node.status = 'available';
    writeFileSync(nodePath, JSON.stringify(node, null, 2) + '\n');
    writeFileSync(join(appRoot, 'index.html'), `<!doctype html><html lang="en"><meta charset="utf-8"><title>${escapeHtml(node.title)}</title><body data-generation="${escapeHtml(order.operationId)}"><main><h1>${escapeHtml(node.title)}</h1><p>The workspace is ready.</p></main></body></html>\n`);
    writeFileSync(resultFile, JSON.stringify({ status: 'ready', summary: 'Fixture capability published.', statePatches: [], question: null, value: null }) + '\n');
    process.exit(0);
  }
  const slug = route.split('/').filter(Boolean).at(-1) ?? 'home';
  const child = join(appRoot, 'children', slug);
  mkdirSync(child, { recursive: true });
  writeFileSync(join(child, 'node.json'), JSON.stringify({
    id: slug,
    title: 'Recovered page',
    kind: 'surface',
    route,
    surface: { heading: 'Recovered page', body: `Published at ${route}`, controls: [] },
  }, null, 2) + '\n');
}

writeFileSync(resultFile, JSON.stringify({ status: 'ready', summary: 'Fixture capability published.', statePatches: [], question: null, value: null }) + '\n');

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}
