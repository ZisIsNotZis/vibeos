# Local browser demo

This walkthrough uses the real VibeOS desktop, server and app storage. In
`deterministic` mode, a newly installed app with no root page opens an offline
note editor. The editor is a fixture, not output from a model. Existing bundled
apps still open their own surfaces.

## Rerun the acceptance checks

From the repo root, use Node.js 22.19+ and install the locked dependencies
with `npm ci` (`npm ci --offline --no-audit --no-fund` if already cached).
Use a locally available Chromium. If you do not have one yet, download
Playwright’s browser once with `npx --no-install playwright install chromium`,
or set `VIBEOS_CHROMIUM_PATH` to an existing executable. If you need to
match the first-save regression environment, point it to Chrome for Testing
`157.0.8103.78` and verify the version from the binary, not the user agent.

```sh
(
  set -e
  TMPDIR=$(mktemp -d "${VIBEOS_TMP_BASE:-/var/tmp}/vibeos.XXXXXX")
  export TMPDIR
  # Optional: export VIBEOS_CHROMIUM_PATH=/path/to/chrome
  if [ -n "${VIBEOS_CHROMIUM_PATH:-}" ]; then "$VIBEOS_CHROMIUM_PATH" --version; fi
  npm run build
  VIBEOS_AGENT_MODE=deterministic npm test
  npx --no-install playwright test --config apps/web/playwright.local.config.ts --trace on
)
```

The commands use a fresh directory under `/var/tmp`, ignoring inherited
`TMPDIR`. If `/var/tmp` is unavailable, not writable, or too low on space,
set `VIBEOS_TMP_BASE` to a short, writable absolute path with free space
(a long path can break Chromium's profile socket). The browser suite starts its own world, state file and job directory,
blocks non-local HTTP(S) requests, and needs loopback ports **35173** (web) and
**39187** (runtime) free. To repeat with clean data, rerun the block rather
than using `--repeat-each`, which would reuse the same running server and its
installed apps.

## Read the evidence

The [status](../STATUS.md) records the prior runs; historical logs, traces and
screenshots are not shipped in the checkout. To produce your own evidence,
run the commands above. The recorded result is a successful build, **78/78**
server tests and **4/4** browser tests at **1280 × 720**.

- The [local browser tests](../apps/web/tests/os.spec.ts) start at the desktop
  home page. The notebook case checks **Search in App Shop → Install → Open**,
  expects **Note saved.** after both saves, and checks the saved text after
  refresh and after closing and reopening the app.
- The other three cases check Settings: execution sliders, theme and background
  mode restored after refresh, and dock position and hidden chrome on maximize.
- The run writes `01-installed.png`, `02-notebook-restored.png`, and
  `03-appearance-restored.png` to the respective test directories under
  `apps/web/test-results/`, along with `trace.zip` files. Open a trace with
  `npx --no-install playwright show-trace /path/to/trace.zip` to inspect actions
  and assertions. The repository's example screenshots are not run artifacts.

## Try it yourself

Start the desktop with fresh local state. In terminal 1, from the repo root:

```sh
(
  set -e
  run=$(mktemp -d "${VIBEOS_TMP_BASE:-/var/tmp}/vibeos.XXXXXX")
  export TMPDIR="$run"
  npm run build
  cp -R world "$run/world"
  VIBEOS_HOST=127.0.0.1 VIBEOS_PORT=39187 VIBEOS_AGENT_MODE=deterministic \
    VIBEOS_WORLD_ROOT="$run/world" VIBEOS_STATE_FILE="$run/state.json" \
    VIBEOS_JOBS_ROOT="$run/jobs" node apps/server/dist/index.js
)
```

In terminal 2:

```sh
TMPDIR="${VIBEOS_TMP_BASE:-/var/tmp}" VITE_VIBEOS_HTTP=http://127.0.0.1:39187 VITE_VIBEOS_SOCKET=ws://127.0.0.1:39187 \
  npm run dev --workspace @vibeos/web -- --host 127.0.0.1 --port 35173 --strictPort
```

1. Go to **http://127.0.0.1:35173/**. Open the launcher from the dock and
   search for **Local Demo Notebook**. No app is installed yet. Choose
   **Search in App Shop**, then **Install** and **Open** in the matching row.
2. Enter some text in **Notes** and click **Save note**. After **Note saved.**
   appears, refresh the browser (confirm the leave-page prompt if shown).
   Your note is still there. Edit and save again, then close the window and
   use the launcher to find and reopen it. Confirm the second edit is still there.
3. Open **Settings** from the launcher. In **Appearance**, choose **Desert**
   and change **Background mode** to **Pad**. Refresh and reopen Appearance;
   both settings should still be selected.

In the manual walkthrough the shell can request its existing public fonts if
online; it falls back to system fonts if they are unavailable. Both terminals
can be stopped with Ctrl+C. If you set `VIBEOS_TMP_BASE`, export it in both
terminals. This demonstration verifies local
install, first open, saved data, and settings. It does not verify live model
integration, generated code quality, validation or repair of model output,
or the time and cost of live generation.
