// Self-contained content for the deterministic adapter, not a runtime app UI.
// The installed name is inserted only into HTML text contexts.
export function localNoteFixture(name: string) {
  const title = name.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <style>
    :root {
      color-scheme: light;
      --page: #f5f4ef; --paper: #fffefd; --text: #262823; --muted: #545a51;
      --line: #c9cbc0; --action: #245846; --hover: #194232; --on-action: #fff;
    }
    :root[data-theme="dark"] {
      color-scheme: dark;
      --page: #1b211e; --paper: #242c26; --text: #e8ede5; --muted: #b8c3b7;
      --line: #556457; --action: #b1d8bf; --hover: #cce8d6; --on-action: #1a3827;
    }
    :root[data-theme="desert"] { --page: #f5ebd8; --paper: #fffaed; --line: #c3ac86; }
    * { box-sizing: border-box; }
    body { margin: 0; color: var(--text); background: var(--page); font: 15px/1.5 system-ui, sans-serif; }
    main { max-width: 680px; margin: 0 auto; padding: clamp(18px, 5vw, 40px); }
    .eyebrow { margin: 0; font-size: .8em; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; color: var(--muted); }
    h1 { margin: 4px 0; font-size: clamp(1.55em, 6vw, 2.3em); line-height: 1.12; overflow-wrap: anywhere; text-wrap: balance; }
    .description { margin: 8px 0 22px; color: var(--muted); text-wrap: pretty; }
    label { display: block; margin-bottom: 6px; font-weight: 650; }
    textarea { display: block; width: 100%; min-height: 132px; resize: vertical; border: 1px solid var(--line); border-radius: 10px; background: var(--paper); color: var(--text); padding: 12px; font: inherit; }
    textarea::placeholder { color: var(--muted); }
    :focus-visible { outline: 2px solid var(--action); outline-offset: 3px; }
    .actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; margin-top: 12px; }
    button { min-height: 42px; padding: 0 16px; border: 0; border-radius: 8px; background: var(--action); color: var(--on-action); font: inherit; font-weight: 650; cursor: pointer; }
    button:hover:not(:disabled) { background: var(--hover); }
    button:active:not(:disabled) { scale: .96; }
    button:disabled { cursor: default; opacity: .65; }
    [role="status"] { margin: 0; color: var(--muted); }
  </style>
</head>
<body>
  <main>
    <p class="eyebrow">Scripted demo</p>
    <h1>${title}</h1>
    <p class="description">Write a note to try local storage. No AI was used, and notes stay in this VibeOS workspace.</p>
    <form>
      <label for="note">Notes</label>
      <textarea id="note" maxlength="16000" placeholder="Write something to remember…" readonly></textarea>
      <div class="actions">
        <button type="submit" disabled>Save note</button>
        <p role="status">Opening local storage…</p>
      </div>
    </form>
  </main>
  <script>
    const form = document.querySelector('form');
    const note = document.querySelector('#note');
    const save = document.querySelector('button');
    const status = document.querySelector('[role="status"]');
    if (window.parent === window) {
      status.textContent = 'Open this demo in VibeOS to edit and save a note.';
    } else {
      window.addEventListener('vibeos:ready', async () => {
        try {
          const saved = await window.vibeOS.storage.read('note');
          note.value = typeof saved === 'string' ? saved : '';
          status.textContent = typeof saved === 'string' ? 'Saved note loaded.' : '';
          note.readOnly = false;
        } catch {
          status.textContent = 'Could not load the note. Reopen this window to try again.';
        }
      }, { once: true });
    }
    note.addEventListener('input', () => {
      save.disabled = false;
      status.textContent = 'Unsaved changes.';
    });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      if (save.disabled) return;
      note.readOnly = true;
      save.disabled = true;
      status.textContent = 'Saving…';
      try {
        await window.vibeOS.storage.write('note', note.value);
        status.textContent = 'Note saved.';
      } catch {
        status.textContent = 'Could not save the note. Try again.';
        save.disabled = false;
      } finally {
        note.readOnly = false;
      }
    });
  </script>
</body>
</html>`;
}
