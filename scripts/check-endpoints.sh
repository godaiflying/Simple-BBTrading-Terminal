#!/usr/bin/env bash
# Checks that every page and API endpoint answers. Sends no writes, so it is safe on the stack you use.
# --watch keeps checking and reports each change. Needs Node 22.18 or later.
set -euo pipefail
exec node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON "$(dirname "$0")/../web/monitor/main.ts" "$@"
