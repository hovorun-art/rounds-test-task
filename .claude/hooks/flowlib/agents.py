"""Subagents of this Claude session: their worktrees (.claude/worktrees/agent-<hex>) and branches."""
import os
import re
import subprocess

from flowlib import git
from flowlib.shell import resolve

AGENT_WORKTREE = re.compile(r'agent-[0-9a-f]{8,}')
AGENT_BRANCH = re.compile(r'worktree-agent-[0-9a-f]{8,}')


def session_pids():
    """This process and its ancestors: the Claude session that runs the hook is one of them."""
    pids, pid = set(), os.getpid()
    while pid > 1 and pid not in pids:
        pids.add(pid)
        out = subprocess.run(['ps', '-o', 'ppid=', '-p', str(pid)], capture_output=True, text=True).stdout.strip()
        pid = int(out) if out.isdigit() else 0
    return pids


def running(pid):
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        pass
    return True


def own_worktree(directory, path):
    """A worktree the Agent tool made for a subagent of this session, not the one the command runs in:
    .claude/worktrees/agent-<hex> of the main checkout, locked by a process of this session or by none that runs."""
    common = git.common_dir(directory)
    if common is None:
        return False
    target = os.path.realpath(resolve(directory, path))
    home = os.path.realpath(os.path.join(os.path.dirname(common), '.claude', 'worktrees'))
    if os.path.dirname(target) != home or not AGENT_WORKTREE.fullmatch(os.path.basename(target)):
        return False
    if os.path.realpath(git.top(directory) or '') == target:
        return False
    for entry in git.worktrees(directory):
        if os.path.realpath(entry['path']) != target:
            continue
        if entry['locked'] is None:
            return True
        owner = re.search(r'\(pid (\d+)', entry['locked'])
        return bool(owner) and (int(owner.group(1)) in session_pids() or not running(int(owner.group(1))))
    return False


def picked(directory, name, main, current):
    """Every commit of the branch is already on the current branch (cherry-picked or merged)."""
    if current is None or name in (main, current) or not git.branch_exists(directory, name):
        return False
    out = git.git(directory, 'cherry', current, name)
    return out is not None and all(line.startswith('-') for line in out.splitlines())


def worked_on(directory, name, main, current):
    """A branch of a subagent of this session: the one checked out in its worktree or, when no worktree holds
    it any more, one named the way the Agent tool (worktree-agent-<hex>) or the work-on skill (<branch>-g<N>) names it."""
    if current is None or name in (main, current):
        return False
    for entry in git.worktrees(directory):
        if entry['branch'] == name:
            return own_worktree(directory, entry['path'])
    return bool(AGENT_BRANCH.fullmatch(name)) or (name.startswith(current + '-g') and name[len(current) + 2:].isdigit())
