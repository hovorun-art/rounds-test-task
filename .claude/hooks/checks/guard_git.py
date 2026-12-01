"""PreToolUse (Bash): decides git commands that write history, move branches or publish them, however they are
spelled (git -C <dir> ..., `cd <dir> && git ...`, chained commands).
  - commit / cherry-pick on the main branch (MAIN_BRANCH in flow.conf): denied, the main branch only receives
    merges. On any other branch: allowed without asking, for the main agent and subagents. `commit --amend`
    asks (it rewrites a commit that may already be reported or pushed), and so does `--no-verify` on a commit or
    a push. In kabanchik mode (.claude/.kabanchik in the checkout) a commit without the "Kabanchik: yes"
    trailer is denied.
  - push of a change or fix branch: allowed. A push that targets the main branch, deletes, forces or pushes
    everything (--all, --mirror, --tags): the user is asked.
    "Allowed" covers the whole Bash command, so it is given only when every part of the command is a plain `cd`
    or one of git add/commit/cherry-pick/push/status/diff/log/show/rev-parse/switch/checkout of a branch, with no
    redirect into a file and no command substitution (a commit message from a quoted heredoc is fine). When only
    part of a command would pass unasked (`npm test && git commit`), the call is denied with a message that names
    the passing part, so the agent runs it as a call of its own and the rest separately.
  - merge, pull, rebase, reset, revert, tag, update-ref, gh pr merge: the user is asked. Allowed unasked:
    `git merge <MAIN_BRANCH>` on a work branch, and `git merge [--no-ff] <branch>` on the main branch for a
    branch the user typed /finish for (flowlib/finished.py); a finished branch alone is not enough.
  - Commands that throw work away (branch -D, worktree remove, clean, stash drop/clear): asked. Allowed unasked:
    the cleanup of what a subagent of this session worked in (flowlib/agents.py), `git worktree unlock <p> &&
    git worktree remove [--force] <p> && git branch -d|-D <b>`, together or one by one.
The branch is the one the command will run on: a `cd` or `git switch -c` / `checkout -b` earlier in the same
command counts. Asking too often is harmless; committing on the main branch or merging unasked is not.
Fails closed: if the check itself breaks, the call is put to the user instead of passing unchecked."""
import os
import re
import shlex

from flowlib import agents, answer, finished, git
from flowlib.shell import (is_assignment, resolve, segments, split_args, without_heredoc_messages)

SAFE_SUBS = {'add', 'commit', 'cherry-pick', 'push', 'merge', 'merge-base', 'status', 'diff', 'log', 'show',
             'rev-parse'}
READ_ONLY_BRANCH = {'--show-current', '--list', '-l', '-a', '--all', '-r', '--remotes', '-v', '-vv', '--verbose'}
GLOBAL_WITH_ARG = {'-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path'}
RISKY_PUSH = {'-f', '--force', '--force-with-lease', '--force-if-includes', '--mirror', '--all', '--tags', '-d',
              '--delete', '--prune'}
INTEGRATING = ('merge', 'pull', 'rebase', 'reset', 'revert', 'tag', 'update-ref')
MERGE_FLAGS = {'--no-edit', '--no-ff', '--ff'}
WRAPPERS = ('command', 'env', 'time', 'exec')

HINTS = {
    'cleanup': ('Unasked: removing a subagent worktree this session made and its branch, as one Bash call of its '
                'own: git worktree unlock <path> && git worktree remove <path> && git branch -D <branch> (<path> '
                'is .claude/worktrees/agent-<id> of the main checkout; <branch> is the one checked out there, or '
                'one with no commit that is not on the current branch).'),
    'merge': ('Unasked: `git merge <main branch>` on a work branch. A branch goes into the main branch through '
              'the finish skill.'),
}


class Early(Exception):
    """A decision that ends the judging at once."""

    def __init__(self, result):
        self.result = result


def writes_or_substitutes(seg):
    for j, token in enumerate(seg):
        if '$(' in token or '`' in token or '<(' in token:
            return True
        if set(token) <= set('<>&|') and '>' in token and token != '>&':
            if not (j + 1 < len(seg) and seg[j + 1] == '/dev/null'):
                return True
    return False


class Judge:
    """Judges the segments of one command; remembers the directory and the branch switches earlier ones made."""

    def __init__(self, cwd, main, raw_command):
        self.cwd, self.main, self.raw = cwd, main, raw_command
        self.asks = []
        self.switched = {}  # repo top-level -> branch switched to earlier in this command
        self.clean = True  # this segment is a cd or a plain git command
        self.allowed = False  # this segment passes unasked

    def judge(self, seg):
        """(text, clean, passes unasked, asks) of one segment."""
        asked_before = len(self.asks)
        self.clean, self.allowed = True, False
        self.segment(seg)
        return shlex.join(seg), self.clean, self.allowed, len(self.asks) > asked_before

    def branch_at(self, directory):
        top = git.top(directory)
        if top is None:
            return None, None
        return top, self.switched.get(top) or git.branch(directory) or 'HEAD'

    def segment(self, seg):
        if writes_or_substitutes(seg):
            self.clean = False
        while seg and (is_assignment(seg[0]) or seg[0] in WRAPPERS):
            self.clean = False
            seg = seg[1:]
        if not seg:
            return
        if seg[0] == 'cd':
            plain, _ = split_args(seg[1:])
            self.cwd = resolve(self.cwd, plain[0] if plain else '~')
        elif seg[0] == 'gh':
            self.clean = False
            if seg[1:3] == ['pr', 'merge']:
                self.asks.append('gh pr merge')
        elif os.path.basename(seg[0]) != 'git':
            self.clean = False
        else:
            self.clean = self.clean and seg[0] == 'git'  # git by a path is judged, never auto-allowed
            self.git(seg)

    def git(self, seg):
        i, directory = 1, self.cwd
        while i < len(seg) and seg[i].startswith('-'):
            if seg[i] == '-C' and i + 1 < len(seg):
                directory = resolve(directory, seg[i + 1])
                i += 2
                continue
            self.clean = False  # -c, --git-dir, --exec-path...: can change what git runs
            i += 2 if seg[i] in GLOBAL_WITH_ARG else 1
        if i >= len(seg):
            return
        sub, args = seg[i], seg[i + 1:]
        if any(re.match(r'--(exec|receive-pack|upload-pack)\b', a) for a in args):
            self.clean = False
        plain, flags = split_args(args)
        if sub in ('switch', 'checkout'):
            return self.switch(directory, args, plain)
        if sub not in SAFE_SUBS | {'branch', 'worktree'}:  # branch and worktree are judged below
            self.clean = False
        if sub in ('commit', 'cherry-pick'):
            self.commit(sub, directory, flags)
        elif sub == 'push':
            self.push(directory, plain, flags)
        elif sub in INTEGRATING:
            self.integrate(sub, directory, plain, flags)
        elif sub == 'branch':
            self.branch(directory, plain, flags)
        elif sub == 'worktree':
            self.worktree(directory, plain, flags)
        elif sub == 'clean' and not set(flags) & {'-n', '--dry-run'}:
            self.asks.append('clean')
        elif sub == 'stash' and plain[:1] in (['drop'], ['clear']):
            self.asks.append('stash ' + plain[0])

    def switch(self, directory, args, plain):
        top = git.top(directory)
        if top is None or '--' in args:
            self.clean = False  # restoring files, or not a repository
            return
        create = {'-c', '-C', '--create', '--force-create', '-b', '-B', '--orphan'}
        name = next((args[j + 1] for j, a in enumerate(args) if a in create and j + 1 < len(args)), None)
        if name is None and len(plain) == 1 and git.branch_exists(directory, plain[0]):
            name = plain[0]
        if name is None and '--detach' in args:
            name = 'HEAD'
        if name:
            self.switched[top] = name
        if not name or set(args) & {'-f', '--force', '--discard-changes'}:
            self.clean = False  # restoring files or forcing: not a plain branch switch

    def commit(self, sub, directory, flags):
        top, branch = self.branch_at(directory)
        if branch == self.main:
            raise Early(answer.deny(
                f'Project rule: never commit on the main branch ({self.main}); the main branch only receives merges. '
                'Commit on the change or fix branch: `git switch -c fix/<name>` as a call of its own, then commit.'))
        if sub == 'commit' and top and os.path.isfile(os.path.join(top, '.claude', '.kabanchik')) \
                and 'Kabanchik: yes' not in self.raw:
            raise Early(answer.deny('Project rule: kabanchik mode is on, so every commit is marked for a later '
                                    'review: add -m "Kabanchik: yes" as a trailer paragraph.'))
        if branch is None:
            self.asks.append(sub)
        elif sub == 'commit' and '--amend' in flags:
            self.asks.append('commit --amend')
        elif sub == 'commit' and any(f == '--no-verify' or re.match(r'-[a-zA-Z]*n', f) for f in flags):
            self.asks.append('commit --no-verify')
        else:
            self.allowed = True

    def push(self, directory, plain, flags):
        _, branch = self.branch_at(directory)
        refspecs = plain[1:]
        to_main = any(re.search(r'(^|:|/)' + re.escape(self.main) + r'$', r.lstrip('+'))
                      or (r.lstrip('+').split(':')[0] == 'HEAD' and ':' not in r and branch == self.main)
                      for r in refspecs)
        deletes = any(r.startswith(':') for r in refspecs)
        forced = any(r.startswith('+') for r in refspecs)
        if '--no-verify' in flags:
            self.asks.append('push --no-verify')
        elif (set(flags) & RISKY_PUSH or any(f.startswith('--force') for f in flags) or to_main or deletes
              or forced or (not refspecs and branch in (self.main, None, 'HEAD'))):
            self.asks.append('push to the main branch, forced or deleting')
        else:
            self.allowed = True

    def integrate(self, sub, directory, plain, flags):
        if sub in ('merge', 'rebase') and set(flags) & {'--abort', '--quit'}:
            return
        if sub == 'merge' and set(flags) <= MERGE_FLAGS and len(plain) == 1:
            _, branch = self.branch_at(directory)
            if plain == [self.main] and branch not in (self.main, None, 'HEAD'):
                self.allowed = True  # the main branch into a work branch: nothing reaches the main branch
                return
            if branch == self.main and finished.finish_typed(directory, plain[0], self.main):
                self.allowed = True  # a branch the user typed /finish for, into the main branch
                return
        self.asks.append(sub)

    def branch(self, directory, plain, flags):
        _, current = self.branch_at(directory)
        deleting = set(flags) & {'-d', '-D', '--delete'}
        if plain and deleting and set(flags) <= {'-d', '-D', '--delete', '--force', '-f'} and all(
                agents.worked_on(directory, b, self.main, current) or agents.picked(directory, b, self.main, current)
                for b in plain):
            self.allowed = True  # a subagent's branch, or every commit of the branch is already on the current one
        elif set(flags) & {'-D', '-f', '--force', '-M', '-C'} or ('--delete' in flags and '--force' in flags):
            self.asks.append('branch ' + ' '.join(sorted(set(flags) & {'-D', '-f', '--force', '-M', '-C', '--delete'})))
            self.clean = False
        elif not (set(flags) <= READ_ONLY_BRANCH and (not plain or set(flags) & {'--list', '-l'})):
            self.clean = False  # creates, renames or deletes a branch: not a plain read

    def worktree(self, directory, plain, flags):
        removable = {'-f', '--force'} if plain[:1] == ['remove'] else set()
        if plain[:1] in (['remove'], ['unlock']) and len(plain) == 2 and set(flags) <= removable \
                and agents.own_worktree(directory, plain[1]):
            self.allowed = True
        elif plain[:1] == ['remove']:
            self.asks.append('worktree remove' + (' --force' if set(flags) & {'-f', '--force'} else ''))
            self.clean = False
        else:
            self.clean = False


def verdict(parts, asks):
    """The decision for the judged segments: pass unasked, split the command, ask, or say nothing."""
    passing = [text for text, clean, ok, _ in parts if clean and ok]
    if passing and all(clean for _, clean, _, _ in parts) and not asks:
        return answer.allow('Project rule: commits and pushes of a branch other than the main branch, merging the '
                            "main branch into it, and removing this session's finished subagent worktrees need "
                            'no approval.')
    if passing:
        return answer.deny('Project rule: split this command. These parts pass unasked when they are one Bash call '
                           'of their own, chained with && only to each other and to cd (keep the cd or git -C they '
                           'need): ' + ' && '.join(passing) + '. Run the rest ('
                           + (', '.join(sorted(set(asks))) or 'the other commands') + ') as a separate call.')
    if asks:
        hints = []
        if any(a.startswith(('branch', 'worktree')) for a in asks):
            hints.append(HINTS['cleanup'])
        if any(a in ('merge', 'pull') for a in asks):
            hints.append(HINTS['merge'])
        return answer.ask('Project rule: ' + ', '.join(sorted(set(asks))) + " needs the user's approval (merges and "
                          'history rewrites are never done unasked). ' + ' '.join(hints))
    return answer.Result()


def check(event, project):
    raw = (event.get('tool_input') or {}).get('command', '')
    if 'git' not in raw and 'gh' not in raw:
        return answer.Result()
    command = without_heredoc_messages(raw)
    found = segments(command)
    if found is None:  # unparseable (unbalanced quotes, heredoc bodies): fall back to text matching
        risky = r'\bgit\b[^|;&]*\b(commit|cherry-pick|push|merge|pull|rebase|reset|revert|tag|update-ref|clean)\b'
        if re.search(r'\bgh\s+pr\s+merge\b', command) or re.search(risky, command):
            return answer.ask("Project rule: this git command could not be parsed, so it needs the user's approval.")
        return answer.Result()
    judge = Judge(event.get('cwd') or os.getcwd(), project.main, raw)
    try:
        parts = [judge.judge(seg) for seg in found]
    except Early as stop:
        return stop.result
    return verdict(parts, judge.asks)
