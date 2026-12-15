# VibeOS local operation

The [acceptance dashboard](dashboard.html) is the current snapshot. The
[claims ledger](../papers/CLAIMS.md) describes earlier revisions. The
September 2026 milestone predates the current provider and browser checks.

For the [Orbit demo](local-browser-demo.md), use `npm run demo` after `npm ci`. It uses a local template and a separate world. The following provider settings apply to live generation only.

## Live generation

Run the server on a trusted machine and network. Set `VIBEOS_MODEL_TOKEN`
on the server or place the token alone in `~/.config/vibeos/model-token`
(mode 0600). The adapter starts a private loopback Responses endpoint for each
worker, including repairs and resumed questions. The host supplies the bearer
header. Neither the token nor the upstream URL is required in worker arguments.
The worker runs as the local user. Environment filtering does not provide
filesystem isolation from this user's credentials.

The [relay](../apps/server/src/model-relay.ts) uses two private HTTP addresses
for one service. Requests and tokens traverse that network in plaintext.
The active model is declared in [shared](../packages/shared/src/index.ts).
Legacy model and prefix fields in saved settings are ignored for routing.
The CLI can fall back to generic model metadata. Support for each reasoning
level and search option depends on the provider.

Connection loss before response headers, idle timeout (two hours), overload
and selected temporary HTTP failures trigger endpoint rotation. A failed
round backs off with jitter up to one minute, indefinitely while connected.
Each retry retains the request body and idempotency key. Exactly-once
processing depends on upstream support. A response already being streamed
is never replayed by the relay. Authentication and invalid input require
correction. An explicit positive `VIBEOS_GENERATION_TIMEOUT_MS` limits a
worker, including its retries. By default there is no whole-worker deadline.

## Recovery and scope

Inspect `world/.jobs/` for staged files, events, validation and publication
records. Treat them as private. A live worker can resume a pending question
within the same server process. Restarting the server loses that in-memory
association. Check the job and live world before resubmitting interrupted
work. There is no automatic cross-restart job replay.

See the [runtime design](vibeos-design.md), [generation contract](generation-harness-plan.md)
and [core boundary](../AGENTS.md). Production isolation, accessibility
certification, provenance and collaboration remain open.
