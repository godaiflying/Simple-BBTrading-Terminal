#!/usr/bin/env bash
# Checks the GitHub workflows, the shell scripts and the git hook. Needs only Docker.
set -euo pipefail
cd "$(dirname "$0")/.."
in_repo() { docker run --rm -v "$PWD:/repo:ro" -w /repo "$@"; }
failed=0
in_repo rhysd/actionlint:1.7.12 -color || failed=1
in_repo --entrypoint shellcheck rhysd/actionlint:1.7.12 scripts/*.sh .githooks/pre-commit || failed=1
in_repo ghcr.io/zizmorcore/zizmor:1.33.1 --offline .github || failed=1
exit "$failed"
