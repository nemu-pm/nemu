#!/bin/bash
# Removes build directories under $NEMU_IOS_OUT_ROOT, including their git worktrees.
#
#   scripts/ios/clean.sh <out-dir>...      # specific runs
#   scripts/ios/clean.sh --older-than 7    # every run not touched for seven days
source "$(dirname "${BASH_SOURCE[0]}")/common.sh"

targets=()
if [ "${1:-}" = "--older-than" ]; then
  days=${2:?usage: scripts/ios/clean.sh --older-than <days>}
  while IFS= read -r dir; do targets+=("$dir"); done < <(
    find "$NEMU_IOS_OUT_ROOT" -mindepth 1 -maxdepth 1 -type d -mtime "+$days" 2>/dev/null
  )
else
  targets=("$@")
fi
[ ${#targets[@]} -gt 0 ] || { ios_log "nothing to clean"; exit 0; }

for out in "${targets[@]}"; do
  case "$out" in
    "$NEMU_IOS_OUT_ROOT"/*) ;;
    *) ios_log "refusing to clean $out: not under $NEMU_IOS_OUT_ROOT"; exit 1 ;;
  esac
  ios_log "removing $out"
  ios_remove_worktree "$out"
  rm -rf "$out"
done
