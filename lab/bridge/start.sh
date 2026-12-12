#!/bin/sh
# Bolbol bridge, one step: free, private Persian speech-to-text on this Mac.
#   curl -fsSL https://raw.githubusercontent.com/alirghase/bolbol/main/lab/bridge/start.sh | sh
# Installs uv (a small Python runner) if it's missing, then runs the bridge from GitHub.
# Stop it with Ctrl-C. Run the same line again any time; it starts in seconds after the first run.
set -e
if ! command -v uv >/dev/null 2>&1; then
  echo "Installing uv (one time)..."
  curl -LsSf https://astral.sh/uv/install.sh | sh
fi
export PATH="$HOME/.local/bin:$HOME/.cargo/bin:$PATH"
echo "Starting the Bolbol bridge..."
exec uvx --python 3.12 --refresh-package bolbol-bridge --from "git+https://github.com/alirghase/bolbol#subdirectory=lab/bridge" bolbol-bridge
