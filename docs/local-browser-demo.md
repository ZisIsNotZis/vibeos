# Orbit · local browser demo

Use Node.js 22.19+ and npm. Run `npm ci` once, then `npm run demo` from the repository root. The web page listens on http://127.0.0.1:35173 and the server uses loopback port 39187. Stop both with Ctrl+C.

[Watch the walkthrough](orbit.mp4) or open the [dashboard](dashboard.html) directly from disk.

1. Enter an unused name such as Nysa. Press Enter, choose Install in App Shop, then Open. Existing names can open an existing app.
2. Write a short note and select Save note. Use New note to add two more. Click a star to read the corresponding entry.
3. Close the journal and reopen it from the shop. Refresh and check the entries. Postcard exports a PNG that includes text from the selected note. Check the image before sharing it.

## What persists

The demo copies the bundled apps on first run. It stores pages, desktop state and unencrypted notes under `.tmp/orbit`. Reuse that directory to continue. Set `VIBEOS_DEMO_DIR` to a fresh directory for a clean desktop. Keep the folder if you want to retain your notes.

A [local template](../world/templates/journal/) supplies the journal. Its canvas renderer uses the name as a seed. The installation, page creation, storage bridge and reopening run through VibeOS. This path requires no model. Other bundled apps may need external resources. Use [live generation](project-status.md) only in a trusted environment.

## Reproduce the checks

Stop running development and demo servers. With Python 3 available, run the following after installing dependencies.

```sh
npx playwright install --no-shell chromium
npm run build
npm test
npm run e2e
```

The first Chromium suite uses the production preview and a fixture worker. The second runs the local journey in a temporary world, including Chinese names and a narrow viewport. Documentation screenshot jobs are opt-in.
