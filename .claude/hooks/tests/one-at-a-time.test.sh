#!/bin/bash
# Tests for scripts/one-at-a-time.sh: a slow check runs only on a branch that holds the main branch, is stopped
# when the main branch moves under it, and is not repeated on files it already passed on.
# Run: bash .claude/hooks/tests/one-at-a-time.test.sh
set -u
SCRIPTS="$(cd "$(dirname "$0")/../../.." && pwd)/scripts"
failures=0

# A project on branch "mine" with a worktree "wt" on branch "theirs"; both have work the main branch lacks.
make_project() {
  local dir
  dir=$(mktemp -d)
  mkdir -p "$dir/.claude" "$dir/scripts"
  echo "MAIN_BRANCH=main" >"$dir/.claude/flow.conf"
  echo wt >"$dir/.gitignore"
  cp "$SCRIPTS/one-at-a-time.sh" "$dir/scripts/"
  git -C "$dir" init -q -b main
  git -C "$dir" add -A
  git -C "$dir" -c user.email=t@t -c user.name=t commit -q -m init
  git -C "$dir" switch -q -c mine
  git -C "$dir" -c user.email=t@t -c user.name=t commit -q --allow-empty -m mine
  git -C "$dir" worktree add -q -b theirs "$dir/wt" main
  git -C "$dir/wt" -c user.email=t@t -c user.name=t commit -q --allow-empty -m theirs
  echo "$dir"
}

expect() {
  if [ "$2" = "$3" ]; then
    echo "ok   $1"
  else
    echo "FAIL $1: expected '$2', got '$3'"
    failures=$((failures + 1))
  fi
}

# The check under test appends a line to a file outside the project, so the runs can be counted.
runs() { wc -l <"$1" 2>/dev/null | tr -d ' '; }

dir=$(make_project); ran=$(mktemp)
(cd "$dir" && bash scripts/one-at-a-time.sh sh -c "echo run >>$ran") >/dev/null 2>&1
expect "a slow check runs on a branch that holds the main branch" 1 "$(runs "$ran")"
rm -rf "$dir" "$ran"

dir=$(make_project); ran=$(mktemp)
git -C "$dir" update-ref refs/heads/main refs/heads/theirs
out=$(cd "$dir" && bash scripts/one-at-a-time.sh sh -c "echo run >>$ran" 2>&1); code=$?
expect "a slow check is refused while the main branch has commits the branch lacks" "1 0" "$code $(runs "$ran")"
[[ "$out" == *"git merge main"* ]]
expect "the refusal names the merge that fixes it" 0 $?
rm -rf "$dir" "$ran"

dir=$(make_project); ran=$(mktemp)
(cd "$dir" && bash scripts/one-at-a-time.sh sh -c "echo run >>$ran") >/dev/null 2>&1
out=$(cd "$dir" && bash scripts/one-at-a-time.sh sh -c "echo run >>$ran" 2>&1)
expect "a slow check that passed on the same files is not run again" 1 "$(runs "$ran")"
[[ "$out" == *"already passed"* ]]
expect "the skipped run says it already passed" 0 $?
git -C "$dir" -c user.email=t@t -c user.name=t commit -q --allow-empty -m "message only"
(cd "$dir" && bash scripts/one-at-a-time.sh sh -c "echo run >>$ran") >/dev/null 2>&1
expect "a commit that changes no file does not bring a new run" 1 "$(runs "$ran")"
echo change >"$dir/file.txt" && git -C "$dir" add file.txt && git -C "$dir" -c user.email=t@t -c user.name=t commit -q -m change
(cd "$dir" && bash scripts/one-at-a-time.sh sh -c "echo run >>$ran") >/dev/null 2>&1
expect "a slow check runs again once the files changed" 2 "$(runs "$ran")"
(cd "$dir" && bash scripts/one-at-a-time.sh sh -c "echo other >>$ran") >/dev/null 2>&1
expect "another slow check on the same files still runs" 3 "$(runs "$ran")"
rm -rf "$dir" "$ran"

dir=$(make_project); ran=$(mktemp)
(cd "$dir" && bash scripts/one-at-a-time.sh sh -c "echo run >>$ran; exit 1") >/dev/null 2>&1
(cd "$dir" && bash scripts/one-at-a-time.sh sh -c "echo run >>$ran; exit 1") >/dev/null 2>&1
expect "a slow check that failed runs again" 2 "$(runs "$ran")"
rm -rf "$dir" "$ran"

dir=$(make_project); ran=$(mktemp)
echo uncommitted >"$dir/file.txt"
(cd "$dir" && bash scripts/one-at-a-time.sh sh -c "echo run >>$ran") >/dev/null 2>&1
(cd "$dir" && bash scripts/one-at-a-time.sh sh -c "echo run >>$ran") >/dev/null 2>&1
expect "a slow check on uncommitted changes always runs" 2 "$(runs "$ran")"
rm -rf "$dir" "$ran"

dir=$(make_project); ran=$(mktemp)
git -C "$dir" update-ref refs/heads/main refs/heads/theirs
(cd "$dir" && bash scripts/one-at-a-time.sh --any-base sh -c "echo run >>$ran") >/dev/null 2>&1
expect "with --any-base a check runs on a branch that lacks commits of the main branch" 1 "$(runs "$ran")"
rm -rf "$dir" "$ran"

dir=$(make_project); ran=$(mktemp); out=$(mktemp)
(cd "$dir" && SLOW_CHECK_POLL=1 bash scripts/one-at-a-time.sh sh -c "echo run >>$ran; sleep 20; echo finished >>$ran") >"$out" 2>&1 &
pid=$!
sleep 1
git -C "$dir" update-ref refs/heads/main refs/heads/theirs
sleep 3
kill -0 "$pid" 2>/dev/null; alive=$?
expect "a running slow check is stopped once the main branch gets commits the branch lacks" "1 1" "$alive $(runs "$ran")"
wait "$pid"
expect "the stopped run fails" 1 $?
grep -q "git merge main" "$out"
expect "the stopped run names the merge that fixes it" 0 $?
(cd "$dir" && git -c user.email=t@t -c user.name=t merge -q -m merge main && bash scripts/one-at-a-time.sh sh -c "echo again >>$ran") >/dev/null 2>&1
expect "the lock is free after a stopped run" 2 "$(runs "$ran")"
kill "$pid" 2>/dev/null
rm -rf "$dir" "$ran" "$out"

dir=$(make_project); ran=$(mktemp)
(cd "$dir" && exec bash scripts/one-at-a-time.sh sh -c "echo run >>$ran; sleep 20; echo finished >>$ran") >/dev/null 2>&1 &
pid=$!
sleep 1
kill -TERM "$pid"; wait "$pid" 2>/dev/null
expect "a check whose script is stopped leaves no lock behind" no "$([ -d "$dir/.git/slow-checks.lock" ] && echo yes || echo no)"
sleep 1
expect "a check whose script is stopped does not go on running" 0 "$(pgrep -f "sleep 20; echo finished >>$ran" | wc -l | tr -d ' ')"
rm -rf "$dir" "$ran"

dir=$(make_project)
(cd "$dir" && bash scripts/one-at-a-time.sh sh -c "exit 3") >/dev/null 2>&1; code=$?
expect "a failing check's exit code is passed on" 3 "$code"
expect "the lock is free after a failing check" no "$([ -d "$dir/.git/slow-checks.lock" ] && echo yes || echo no)"
rm -rf "$dir"

dir=$(make_project); ran=$(mktemp)
(cd "$dir" && bash scripts/one-at-a-time.sh sh -c "echo run >>$ran") >/dev/null 2>&1
expect "the lock is free after a successful check" no "$([ -d "$dir/.git/slow-checks.lock" ] && echo yes || echo no)"
rm -rf "$dir" "$ran"

dir=$(make_project); ran=$(mktemp)
mkdir "$dir/.git/slow-checks.lock" && echo "999999 /gone" >"$dir/.git/slow-checks.lock/owner"
(cd "$dir" && bash scripts/one-at-a-time.sh sh -c "echo run >>$ran") >/dev/null 2>&1
expect "a lock left by a process that is gone is taken over" 1 "$(runs "$ran")"
rm -rf "$dir" "$ran"

dir=$(make_project); ran=$(mktemp)
(cd "$dir" && bash scripts/one-at-a-time.sh sh -c "exit 1") >/dev/null 2>&1
expect "no record is left by a failed check" no "$([ -d "$dir/.git/slow-checks-passed" ] && ls "$dir/.git/slow-checks-passed" | grep -q . && echo yes || echo no)"
rm -rf "$dir" "$ran"

[ "$failures" -eq 0 ] && echo "all passed" || { echo "$failures failed"; exit 1; }
