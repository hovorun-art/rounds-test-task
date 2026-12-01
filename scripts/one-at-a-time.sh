#!/usr/bin/env bash
# Runs the given check (check, check:full, test:e2e, audit) when running it is not wasted work:
#   - the branch holds the main branch: otherwise the run is refused, and a run in progress is stopped when
#     the main branch moves, since it would be repeated after the merge that brings the main branch in (new
#     code, a new migration). `--any-base` as the first argument turns this off: `npm run check` also runs
#     in a subagent's worktree, whose branch follows the change branch, not the main one;
#   - the check did not already pass on the same committed files in the last 12 hours: then it is skipped;
#   - no other worktree runs a slow check: several stacks and container runs at once overload the machine.
# The lock is a directory in the shared git directory, so every worktree sees it; a lock left by a process
# that is gone is taken over.
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
MAIN_BRANCH=main
# shellcheck disable=SC1091
[ -f "$here/../.claude/flow.conf" ] && source "$here/../.claude/flow.conf"
common=$(git rev-parse --path-format=absolute --git-common-dir)
lock="$common/slow-checks.lock"
passed="$common/slow-checks-passed"
any_base=''
if [ "${1:-}" = --any-base ]; then
  any_base=1
  shift
fi

holds_main() {
  [ -n "$any_base" ] || ! git show-ref --verify -q "refs/heads/$MAIN_BRANCH" || git merge-base --is-ancestor "$MAIN_BRANCH" HEAD
}

require_main() {
  if ! holds_main; then
    echo "$1: $MAIN_BRANCH has commits this branch lacks, so this run would have to be repeated. Run \`git merge $MAIN_BRANCH\`, then run it again." >&2
    exit 1
  fi
}

require_main Refused

stamp=''
if [ -z "$(git status --porcelain)" ]; then
  stamp="$passed/$(git rev-parse 'HEAD^{tree}')-$(printf '%s' "$*" | git hash-object --stdin)"
  find "$passed" -type f -mmin +720 -delete 2>/dev/null || true
  if [ -f "$stamp" ]; then
    echo "Skipped: this check already passed on the same files ($(cat "$stamp"))."
    exit 0
  fi
fi

said=''
until mkdir "$lock" 2>/dev/null; do
  owner=$(cat "$lock/owner" 2>/dev/null || true)
  pid=${owner%% *}
  if [ -n "$pid" ] && ! kill -0 "$pid" 2>/dev/null; then
    rm -rf "$lock"
    continue
  fi
  if [ "$said" != "$owner" ]; then
    echo "Waiting: a check runs in another worktree (pid and folder: ${owner:-starting})." >&2
    said=$owner
  fi
  sleep 10
done
run=''
watcher=''
# However the script ends (the check finished, the session stopped its background task, Ctrl-C), the check's
# whole process group goes with it and the lock is freed, so nothing is left hanging for the next run.
stop() {
  [ -z "$run" ] || kill -TERM -- "-$run" 2>/dev/null || true
  if [ -n "$watcher" ]; then
    kill "$watcher" 2>/dev/null || true
    wait "$watcher" 2>/dev/null || true
  fi
  rm -rf "$lock"
}
trap stop EXIT
trap 'exit 143' TERM INT HUP
echo "$$ $PWD" > "$lock/owner"

require_main Refused  # the main branch may have moved during the wait

# The check runs as a process group of its own, so the watcher can stop all of it when the main branch moves.
set -m
"$@" &
run=$!
(while sleep "${SLOW_CHECK_POLL:-10}"; do holds_main || { kill -TERM -- "-$run" 2>/dev/null; break; }; done) &
watcher=$!
set +m
code=0
wait "$run" || code=$?
run=''
require_main Stopped
[ "$code" -eq 0 ] || exit "$code"

if [ -n "$stamp" ]; then
  mkdir -p "$passed"
  echo "$(git rev-parse --short HEAD), $(date '+%Y-%m-%d %H:%M')" > "$stamp"
fi
