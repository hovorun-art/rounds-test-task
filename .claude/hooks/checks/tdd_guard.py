"""PreToolUse (Write|Edit|MultiEdit): strict test first. Blocks editing source files (SRC_PATTERN) until a test
file (TEST_PATTERN) has changed on the current branch, committed or not, compared with MAIN_BRANCH. Off unless
TDD_STRICT=1 in .claude/flow.conf. Paths are taken relative to the git checkout that holds the file, so a
parallel group working in its own worktree is checked against its own branch, not the main one."""
import os
import re

from flowlib import answer, git


def relative_to_checkout(path):
    """(the checkout's top, the path relative to it) for a file that may not exist yet, or None outside git."""
    directory, rest = os.path.dirname(path), os.path.basename(path)
    while not os.path.isdir(directory):  # new folders
        rest = os.path.join(os.path.basename(directory), rest)
        directory = os.path.dirname(directory)
    top = git.top(directory)
    if not top:
        return None
    top, directory = os.path.realpath(top), os.path.realpath(directory)
    return top, (directory[len(top):] + '/' + rest).lstrip('/')


def changed_files(top, main):
    committed = git.output(top, 'diff', '--name-only', main + '...HEAD') or ''
    uncommitted = [line[3:] for line in (git.output(top, 'status', '--porcelain', '-uall') or '').splitlines()]
    return committed.splitlines() + uncommitted


def check(event, project):
    path = (event.get('tool_input') or {}).get('file_path', '')
    if not path or project.conf['TDD_STRICT'] != '1':
        return answer.Result()
    located = relative_to_checkout(path if os.path.isabs(path) else os.path.join(project.dir, path))
    if not located:
        return answer.Result()
    top, rel = located
    source, test = project.conf['SRC_PATTERN'], project.conf['TEST_PATTERN']
    if not re.search(source, rel) or re.search(test, rel):
        return answer.Result()
    if any(re.search(test, changed) for changed in changed_files(top, project.main)):
        return answer.Result()
    return answer.refuse('Blocked: test first (TDD_STRICT=1 in .claude/flow.conf).\n'
                         f'No test file has changed on this branch yet, so {rel} may not be edited.\n'
                         'Write the test for the scenario first, run it and see it fail, then implement.')
