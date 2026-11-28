# Local browser demo

This walkthrough uses the real VibeOS desktop, server and app storage. In
`deterministic` mode, a newly installed app with no root page opens an offline
note editor. The editor is a fixture, not output from a model. Existing bundled
apps still open their own surfaces.

## Rerun the acceptance checks

With the checkout’s dependencies installed and Chromium already available, run
from the repo root (Node 22.19+):

```sh
export TMPDIR="$(mktemp -d "${TMPDIR:-/tmp}/vibeos-browser.XXXXXX")"
# Optional: use a local Chromium instead of Playwright's installed browser.
# export VIBEOS_CHROMIUM_PATH=/path/to/chromium
npm run build
VIBEOS_AGENT_MODE=deterministic npm test
npx --no-install playwright test --config apps/web/playwright.local.config.ts
```

The browser suite starts a fresh world, state file and job directory under
`TMPDIR`. It uses loopback ports **35173** (web) and **39187** (runtime), refuses
existing servers and aborts non-local HTTP(S) requests (including public fonts).
Run it with those two ports free. Use a short, writable base for `TMPDIR`
(e.g. `/var/tmp` on Linux) to leave room for Chromium’s profile socket path. Screenshots of the installed app, resumed
notebook and restored Appearance settings are written to Playwright’s output
directory (`apps/web/test-results` by default).

## Try it yourself

Start the desktop with fresh local state. In terminal 1, from the repo root:

```sh
npm run build
run="$(mktemp -d)"
cp -R world "$run/world"
VIBEOS_HOST=127.0.0.1 VIBEOS_PORT=39187 VIBEOS_AGENT_MODE=deterministic \
  VIBEOS_WORLD_ROOT="$run/world" VIBEOS_STATE_FILE="$run/state.json" \
  VIBEOS_JOBS_ROOT="$run/jobs" node apps/server/dist/index.js
```

In terminal 2:

```sh
VITE_VIBEOS_HTTP=http://127.0.0.1:39187 VITE_VIBEOS_SOCKET=ws://127.0.0.1:39187 \
  npm run dev --workspace @vibeos/web -- --host 127.0.0.1 --port 35173 --strictPort
```

1. Go to **http://127.0.0.1:35173/**. Open the launcher from the dock and
   search for **Local Demo Notebook**. No app is installed yet. Choose
   **Search in App Shop**, then **Install** and **Open** in the matching row.
2. Enter some text in **Notes** and click **Save note**. After **Note saved.**
   appears, refresh the browser (confirm the leave-page prompt if shown).
   Your note is still there. Edit and save again, then close the window and
   use the launcher to find and reopen it.
3. Open **Settings** from the launcher. In **Appearance**, choose **Desert**
   and change **Background mode** to **Pad**. Refresh and reopen Appearance;
   both settings should still be selected.

In the manual walkthrough the shell can request its existing public fonts if
online; it falls back to system fonts if they are unavailable. Both terminals
can be stopped with Ctrl+C. This demonstration does not exercise real model
credentials, generated code quality, agent verification or repair, or paid
workflow latency/cost. It verifies local install, first open, saved data and
settings, not production generation.
