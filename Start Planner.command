#!/bin/bash
# Double-click to start My Daily Planner (local server mode, SQLite).
# If it is already running this only opens the browser.

cd "$(dirname "${BASH_SOURCE[0]}")" || exit 1

pause_and_exit() {
  echo
  read -n 1 -s -r -p "Press any key to close this window."
  echo
  exit "${1:-1}"
}

# Finder starts scripts with a minimal PATH, so look in the usual Node locations.
if ! command -v node >/dev/null 2>&1; then
  for dir in \
    /opt/homebrew/bin \
    /usr/local/bin \
    "$HOME/.volta/bin" \
    "$HOME/.local/share/fnm/aliases/default/bin" \
    "$HOME/Library/Application Support/fnm/aliases/default/bin" \
    "$HOME/.fnm/aliases/default/bin" \
    "$HOME/.asdf/shims" \
    "$HOME/.local/share/mise/shims" \
    "$HOME/.nodenv/shims"; do
    if [ -x "$dir/node" ]; then
      PATH="$dir:$PATH"
      break
    fi
  done
fi
if ! command -v node >/dev/null 2>&1 && [ -d "$HOME/.nvm/versions/node" ]; then
  newest="$(ls -1 "$HOME/.nvm/versions/node" 2>/dev/null | sort -t. -k1.2,1n -k2,2n -k3,3n | tail -n 1)"
  if [ -n "$newest" ] && [ -x "$HOME/.nvm/versions/node/$newest/bin/node" ]; then
    PATH="$HOME/.nvm/versions/node/$newest/bin:$PATH"
  fi
fi
export PATH

if ! command -v node >/dev/null 2>&1; then
  echo "My Daily Planner needs Node.js, which was not found on this Mac."
  echo
  echo "Install the current LTS version from https://nodejs.org and double-click this file again."
  echo "(Without Node you can still open dist/Planner.html directly — that copy keeps its data in the browser.)"
  pause_and_exit 1
fi

if ! node -e 'const [a, b] = process.versions.node.split(".").map(Number); process.exit(a > 22 || (a === 22 && b >= 13) ? 0 : 1)'; then
  echo "My Daily Planner needs Node.js 22.13 or newer. This Mac has $(node -v)."
  echo
  echo "Install the current LTS version from https://nodejs.org and double-click this file again."
  pause_and_exit 1
fi

if [ ! -d node_modules ]; then
  echo "First start: installing the build tools (one time, needs internet) …"
  if ! command -v npm >/dev/null 2>&1; then
    echo "npm was not found next to Node.js. Reinstall Node.js from https://nodejs.org."
    pause_and_exit 1
  fi
  if ! npm install --no-audit --no-fund; then
    echo
    echo "Installing failed. Check the messages above, then double-click this file again."
    pause_and_exit 1
  fi
fi

node scripts/planner.mjs
status=$?
if [ "$status" -ne 0 ]; then
  echo
  echo "The planner stopped with an error (code $status). Your data was not changed by this."
  pause_and_exit "$status"
fi
exit 0
