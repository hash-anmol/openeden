#!/usr/bin/env bash
# Double-click on macOS (or run directly) to launch the interactive OpenEden setup wizard.
set -euo pipefail
cd "$(dirname "$0")"
exec bash ./wizard.sh
