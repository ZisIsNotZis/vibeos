#!/usr/bin/env bash
set -euo pipefail
umask 077

port_is_available() {
  python3 - "$1" <<'PY'
import socket, sys
sock = socket.socket()
try:
    sock.bind(('127.0.0.1', int(sys.argv[1])))
except OSError:
    raise SystemExit(1)
finally:
    sock.close()
PY
}

script_directory="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
kit_source="${VIBEOS_KIT_SOURCE:-$script_directory/..}"
package_app="$script_directory/world/apps/app-neighbor-library"
runtime_world="$script_directory/runtime/world"
installed_app="$runtime_world/apps/app-neighbor-library"
state_file="$installed_app/data/state.json"
server_port="${LIBRARY_DEMO_SERVER_PORT:-18791}"
web_port="${LIBRARY_DEMO_WEB_PORT:-15176}"
mode="${1:-fresh}"

if [[ "$mode" != 'fresh' && "$mode" != '--resume' ]]; then
  printf 'Usage: %s [--resume]\n' "$0" >&2
  exit 2
fi
if [[ ! -f "$kit_source/apps/server/dist/index.js" || ! -f "$kit_source/node_modules/vite/bin/vite.js" ]]; then
  printf 'The V5.3 source or installed dependencies were not found relative to this package. Set VIBEOS_KIT_SOURCE if needed.\n' >&2
  exit 2
fi
if [[ "$mode" == 'fresh' ]]; then
  if [[ -e "$runtime_world" || -L "$runtime_world" ]]; then
    printf 'A demo world already exists. Use --resume to keep its state.\n' >&2
    exit 3
  fi
  if [[ ! -f "$package_app/node.json" || ! -f "$package_app/app-spec.json" || ! -f "$package_app/children/route-e7024ac054e48e1523d5/index.html" ]]; then
    printf 'The generated library demo package is incomplete.\n' >&2
    exit 2
  fi
  mkdir -p -- "$runtime_world/apps"
  cp -a -- "$package_app" "$installed_app"
else
  if [[ ! -f "$installed_app/node.json" || ! -f "$state_file" ]]; then
    printf 'There is no saved demo state to resume. Run once, open the app, then use --resume.\n' >&2
    exit 4
  fi
fi
if ! port_is_available "$server_port" || ! port_is_available "$web_port"; then
  printf 'A demo port is already in use. Set LIBRARY_DEMO_SERVER_PORT and LIBRARY_DEMO_WEB_PORT to free local ports.\n' >&2
  exit 5
fi

session_state_directory="$(mktemp -d "${TMPDIR:-/tmp}/vibeos-library-demo-session.XXXXXXXX")"
server_pid=''
web_pid=''
cleanup_owned_processes() {
  if [[ -n "$web_pid" ]]; then kill "$web_pid" 2>/dev/null || true; wait "$web_pid" 2>/dev/null || true; fi
  if [[ -n "$server_pid" ]]; then kill "$server_pid" 2>/dev/null || true; wait "$server_pid" 2>/dev/null || true; fi
  if [[ -n "$session_state_directory" && "$session_state_directory" == "${TMPDIR:-/tmp}"/vibeos-library-demo-session.* ]]; then
    python3 - "$session_state_directory" <<'PY'
import shutil, sys
shutil.rmtree(sys.argv[1], ignore_errors=True)
PY
  fi
}
trap cleanup_owned_processes EXIT INT TERM

VIBEOS_WORLD_ROOT="$runtime_world" \
VIBEOS_STATE_FILE="$session_state_directory/runtime-state.json" \
VIBEOS_JOBS_ROOT="$session_state_directory/jobs" \
VIBEOS_PORT="$server_port" \
VIBEOS_HOST=127.0.0.1 \
VIBEOS_AGENT_MODE=deterministic \
node "$kit_source/apps/server/dist/index.js" &
server_pid=$!
(
  cd -- "$kit_source/apps/web"
  export VITE_VIBEOS_SOCKET="ws://127.0.0.1:$server_port"
  export VITE_VIBEOS_HTTP="http://127.0.0.1:$server_port"
  exec node "$kit_source/node_modules/vite/bin/vite.js" --host 127.0.0.1 --port "$web_port" --strictPort
) &
web_pid=$!

for _ in $(seq 1 60); do
  if curl --silent --fail "http://127.0.0.1:$server_port/health" >/dev/null && curl --silent --fail "http://127.0.0.1:$web_port/" >/dev/null; then break; fi
  sleep 0.25
done
if ! curl --silent --fail "http://127.0.0.1:$server_port/health" >/dev/null || ! curl --silent --fail "http://127.0.0.1:$web_port/" >/dev/null; then
  printf 'The local V5.3 runtime or UI did not become ready.\n' >&2
  exit 6
fi
if [[ "$mode" == '--resume' ]]; then
  printf 'Resumed the saved synthetic library state.\n'
else
  printf 'Started the synthetic library workflow with zero records.\n'
fi
printf 'Local VIBE Studio is ready at http://127.0.0.1:%s/\n' "$web_port"
printf 'No browser is launched and no model is called. Press Ctrl-C to stop. The app state is stored under this package runtime directory and can be reopened with --resume.\n'
wait "$web_pid"
