#!/usr/bin/env bash
# =============================================================================
# THE TWO-TREES SYNC — backend/ (dev tree) <-> frontend/api/backend (deployed)
#
# QuillBytes ships TWO copies of the Python backend:
#   backend/                  — the dev tree: the real pytest suite, conftest,
#                               dev tools (seed_carddoc_session.py,
#                               mock_engine_run.py)
#   frontend/api/backend/     — the DEPLOYED copy: Vercel's Python serverless
#                               entry (frontend/api/index.py) imports exactly
#                               this tree. Production truth lives here.
#
# History bit us twice (2026-12): fixes landed ONLY in the deployed copy and
# backend/ silently rotted (+12s pacing, the dev-debug wire, the missing-key
# truth). Any agent reading backend/ then resurrected dead values. This script
# is the antidote — run it BEFORE you trust backend/, and AFTER you edit
# either tree, and NEVER commit with drift.
#
# Usage:
#   scripts/sync_deployed_copy.sh check   # report drift only (exit 1 on drift)
#   scripts/sync_deployed_copy.sh pull    # deployed -> dev  (the common fix)
#   scripts/sync_deployed_copy.sh push    # dev -> deployed  (after deliberate
#                                         #   dev-tree edits; re-run check)
# =============================================================================
set -uo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DEV="$REPO/backend/app"
DEP="$REPO/frontend/api/backend/app"
EXCLUDES="-not -path '*__pycache__*'"

mode="${1:-check}"

drift() {
  # drift <from> <to> <label>
  diff -rq "$1" "$2" 2>/dev/null | grep -v '__pycache__' || true
}

case "$mode" in
  check)
    echo "== deployed -> dev drift =="
    d1="$(drift "$DEP" "$DEV")"
    echo "== dev -> deployed drift =="
    d2="$(drift "$DEV" "$DEP")"
    if [ -z "$d1$d2" ]; then
      echo "PARITY OK — the two trees match (modulo __pycache__)."
      exit 0
    fi
    echo "$d1$d2"
    echo ""
    echo "DRIFT DETECTED. Fix: scripts/sync_deployed_copy.sh pull   (deployed is truth)"
    exit 1
    ;;
  pull)
    (cd "$DEP" && find . -name '__pycache__' -prune -o -type f -print0) | \
      while IFS= read -r -d '' f; do
        mkdir -p "$DEV/$(dirname "$f")"
        cp "$DEP/$f" "$DEV/$f"
      done
    echo "PULLED deployed -> dev. Run 'check' to confirm parity."
    ;;
  push)
    (cd "$DEV" && find . -name '__pycache__' -prune -o -type f -print0) | \
      while IFS= read -r -d '' f; do
        mkdir -p "$DEP/$(dirname "$f")"
        cp "$DEV/$f" "$DEP/$f"
      done
    echo "PUSHED dev -> deployed. Run 'check' to confirm parity."
    ;;
  *)
    echo "Usage: scripts/sync_deployed_copy.sh [check|pull|push]"
    exit 2
    ;;
esac
