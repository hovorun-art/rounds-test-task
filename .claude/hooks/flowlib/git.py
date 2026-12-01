"""Questions to git. Every function answers None (or False) when git fails, never raises."""
import subprocess


def output(directory, *args):
    """The raw stdout of `git -C directory args`, or None when the command fails."""
    try:
        done = subprocess.run(['git', '-C', directory, *args], capture_output=True, text=True, timeout=5)
    except Exception:
        return None
    return done.stdout if done.returncode == 0 else None


def git(directory, *args):
    """The stripped stdout, or None when the command fails (an empty answer is '', not None)."""
    out = output(directory, *args)
    return None if out is None else out.strip()


def succeeds(directory, *args):
    return output(directory, *args) is not None


def top(directory):
    return git(directory, 'rev-parse', '--show-toplevel')


def common_dir(directory):
    return git(directory, 'rev-parse', '--path-format=absolute', '--git-common-dir')


def branch(directory):
    """The checked-out branch, or None when detached."""
    return git(directory, 'symbolic-ref', '--short', '-q', 'HEAD')


def branch_exists(directory, name):
    return succeeds(directory, 'show-ref', '--verify', '-q', 'refs/heads/' + name)


def is_ancestor(directory, ancestor, descendant):
    return succeeds(directory, 'merge-base', '--is-ancestor', ancestor, descendant)


def worktrees(directory):
    """[{'path', 'branch' (None when detached), 'locked' (the `locked ...` line, or None)}]."""
    found = []
    for block in (output(directory, 'worktree', 'list', '--porcelain') or '').split('\n\n'):
        lines = block.splitlines()
        if not lines:
            continue
        entry = {'path': lines[0][len('worktree '):], 'branch': None, 'locked': None}
        for line in lines[1:]:
            if line.startswith('branch refs/heads/'):
                entry['branch'] = line[len('branch refs/heads/'):]
            elif line == 'locked' or line.startswith('locked '):
                entry['locked'] = line
        found.append(entry)
    return found
