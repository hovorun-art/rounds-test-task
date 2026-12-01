"""Helpers of the hook tests: temporary git projects and tool events. The checks run in this process."""
import contextlib
import io
import os
import shutil
import subprocess
import tempfile
import unittest

from flowlib.conf import Project
from run import run

__all__ = ['Project', 'TempDirs', 'git', 'try_git', 'write', 'init_repo', 'commit', 'bash', 'tool_event',
           'run_broken', 'HOOKS_DIR']

HOOKS_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def run_broken(name, project):
    """The Result of hook `name` given input that is not JSON; the traceback it prints is not shown."""
    with contextlib.redirect_stderr(io.StringIO()):
        return run(name, [], 'not json', project)


def try_git(directory, *args):
    return subprocess.run(['git', '-C', directory, '-c', 'user.email=t@t', '-c', 'user.name=t', *args],
                          capture_output=True, text=True)


def git(directory, *args):
    done = try_git(directory, *args)
    assert done.returncode == 0, f'git {args} failed: {done.stderr}'
    return done.stdout.strip()


def write(path, text=''):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8') as out:
        out.write(text)


def init_repo(directory, branch='main', conf='MAIN_BRANCH=main\n'):
    """A repository on `branch` with the flow.conf and one commit."""
    write(os.path.join(directory, '.claude', 'flow.conf'), conf)
    git(directory, 'init', '-q', '-b', branch)
    git(directory, 'add', '-A')
    git(directory, 'commit', '-q', '--allow-empty', '-m', 'init')


def commit(directory, message='work', files=None):
    """Commits the given files ({'path/in/repo': 'text'}), or an empty commit; returns the new HEAD."""
    for path, text in (files or {}).items():
        write(os.path.join(directory, path), text)
    git(directory, 'add', '-A')
    git(directory, 'commit', '-q', '--allow-empty', '-m', message)
    return git(directory, 'rev-parse', 'HEAD')


def bash(command, cwd):
    return {'tool_name': 'Bash', 'tool_input': {'command': command}, 'cwd': cwd}


def tool_event(tool, cwd=None, **tool_input):
    event = {'tool_name': tool, 'tool_input': tool_input}
    if cwd:
        event['cwd'] = cwd
    return event


class TempDirs(unittest.TestCase):
    """A test case that can make temporary directories, removed when the test (or the class) is over."""

    @classmethod
    def class_tmp(cls):
        folder = os.path.realpath(tempfile.mkdtemp())
        cls.addClassCleanup(shutil.rmtree, folder, True)
        return folder

    def tmp(self):
        folder = os.path.realpath(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, folder, True)
        return folder
