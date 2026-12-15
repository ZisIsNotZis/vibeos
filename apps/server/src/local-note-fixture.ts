import { readFileSync } from 'node:fs';

// Freeze the replaceable demo content into each newly published world node.
export function localNoteFixture(name: string) {
  const read = (file: string) => readFileSync(new URL('../../../world/templates/journal/' + file, import.meta.url), 'utf8');
  const values = {
    title: name.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;'),
    sky: read('sky.js'),
    journal: read('journal.js')
  };
  return read('index.html').replace(/{{(title|sky|journal)}}/g, (_, key: keyof typeof values) => values[key]);
}
