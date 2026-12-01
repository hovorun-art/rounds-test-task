"""guard_git: removing what a subagent of this session worked in (its worktree and branch) passes unasked."""
import os
import shutil
import subprocess
import unittest

from checks import guard_git
from tests.support import Project, TempDirs, bash, commit, git, init_repo

# A subagent's worktree: the project is on branch "work", the Agent tool made .claude/worktrees/agent-0123abcd on
# branch "work-g1" (or BRANCH) with one commit.
FULL = 'git worktree unlock {wt} && git worktree remove {wt} && git branch -D work-g1'
# (name, lock owner: ours|other|gone|nopid|none, state of the branch on "work": picked|merged|partly|empty|no,
#  command, expected, options)
CLEANUP = [
    ('removing a cherry-picked subagent worktree of this session is allowed', 'ours', 'picked', FULL, 'allow', {}),
    ('removing a subagent worktree whose locking session has ended is allowed', 'gone', 'picked', FULL, 'allow', {}),
    ('removing an unlocked subagent worktree is allowed', 'none', 'picked',
     'git worktree remove {wt} && git branch -D work-g1', 'allow', {}),
    ('removing a subagent worktree of another running session asks', 'other', 'picked',
     'git worktree unlock {wt} && git worktree remove {wt}', 'ask', {}),
    ("full cleanup of another running session's worktree is denied with a split hint", 'other', 'picked', FULL, 'deny', {}),
    ('removing the worktree and its group branch that is not picked is allowed', 'ours', 'no', FULL, 'allow', {}),
    ('deleting a group branch of the current branch that is not picked is allowed', 'ours', 'no',
     'git branch -D work-g1', 'allow', {}),
    ('deleting a picked branch alone is allowed', 'ours', 'picked', 'git branch -D work-g1', 'allow', {}),
    ('deleting a group branch with -d is allowed', 'ours', 'picked', 'git branch -d work-g1', 'allow', {}),
    ('cleanup with remove --force and branch -d is allowed', 'ours', 'no',
     'git worktree unlock {wt} && git worktree remove --force {wt} && git branch -d work-g1', 'allow', {}),
    ('remove --force of a subagent worktree is allowed', 'ours', 'picked', 'git worktree remove --force {wt}', 'allow', {}),
    ("remove --force of another running session's subagent worktree asks", 'other', 'picked',
     'git worktree remove --force {wt}', 'ask', {}),
    ('deleting the branch the Agent tool named is allowed', 'ours', 'no', 'git branch -D worktree-agent-0123abcd', 'allow',
     {'branch': 'worktree-agent-0123abcd'}),
    ('deleting the branch checked out in a subagent worktree is allowed', 'ours', 'no',
     'git worktree remove -f {wt} && git branch -D side', 'allow', {'branch': 'side'}),
    ('deleting another branch not picked asks', 'ours', 'no', 'git branch -D other', 'ask', {}),
    ("deleting an unpicked branch of a worktree that is not a subagent's asks", 'none', 'no', 'git branch -D side', 'ask',
     {'branch': 'side', 'path': '.claude/worktrees/feature-x'}),
    ("deleting the branch of another running session's subagent asks", 'other', 'no', 'git branch -D side', 'ask',
     {'branch': 'side'}),
    ('deleting a branch picked only in part asks', 'none', 'partly', 'git branch -D side', 'ask',
     {'branch': 'side', 'path': '.claude/worktrees/feature-x'}),
    ('deleting a branch merged into the current one is allowed', 'none', 'merged', 'git branch -D side', 'allow',
     {'branch': 'side', 'path': '.claude/worktrees/feature-x'}),
    ('deleting a branch with no commits of its own is allowed', 'none', 'empty', 'git branch -D side', 'allow',
     {'branch': 'side', 'path': '.claude/worktrees/feature-x'}),
    ('a group branch named like the work-on skill names it is allowed once its worktree is gone', 'none', 'no',
     'git worktree remove {wt} && git branch -D work-g2', 'allow', {'branch': 'work-g2'}),
    ('a branch that only starts like a group branch asks', 'none', 'no', 'git branch -D work-gx', 'ask',
     {'branch': 'work-gx', 'path': '.claude/worktrees/feature-x'}),
    ('removing two subagent worktrees in one command asks for the one that is not a subagent\'s', 'ours', 'picked',
     'git worktree remove {wt} {wt}/../feature-x', 'ask', {}),
    ('deleting the main branch asks', 'ours', 'picked', 'git branch -D main', 'ask', {}),
    ('deleting the current branch asks', 'ours', 'picked', 'git branch -D work', 'ask', {}),
    ('deleting one picked and one unpicked branch asks', 'ours', 'picked', 'git branch -D work-g1 main', 'ask', {}),
    ('a worktree locked without a pid asks', 'nopid', 'picked',
     'git worktree unlock {wt} && git worktree remove {wt}', 'ask', {}),
    ('an agent worktree outside .claude/worktrees asks', 'none', 'picked', 'git worktree remove {wt}', 'ask',
     {'path': 'agent-0123abcd'}),
    ('a worktree in .claude/worktrees with another name asks', 'none', 'picked', 'git worktree remove {wt}', 'ask',
     {'path': '.claude/worktrees/feature-x'}),
    ('removing the worktree the command runs in asks', 'none', 'picked', 'cd {wt} && git worktree remove .', 'ask', {}),
    ('cleanup after a cd is allowed', 'ours', 'picked', 'cd {wt}/.. && ' + FULL, 'allow', {}),
    ('cleanup chained with a push is allowed', 'ours', 'picked', FULL + ' && git push -u origin work', 'allow', {}),
    ('cleanup chained with another program is denied with a split hint', 'ours', 'picked',
     FULL + ' && rm -rf node_modules', 'deny', {}),
]


class SubagentCleanupTest(TempDirs):
    @classmethod
    def setUpClass(cls):
        """The project on branch "work" (and a branch "other" with a commit of its own), built once and copied."""
        cls.base = os.path.join(cls.class_tmp(), 'base')
        os.makedirs(cls.base)
        init_repo(cls.base)
        git(cls.base, 'switch', '-q', '-c', 'other')
        commit(cls.base, 'other')
        git(cls.base, 'switch', '-q', '-c', 'work', 'main')

    def case(self, owner, state, command, options):
        branch = options.get('branch', 'work-g1')
        folder = os.path.join(self.tmp(), 'project')
        shutil.copytree(self.base, folder, symlinks=True)
        wt = os.path.join(folder, options.get('path', '.claude/worktrees/agent-0123abcd'))
        git(folder, 'worktree', 'add', '-q', '-b', branch, wt)
        if state != 'empty':
            commit(wt, 'group', {'x.txt': 'x'})
        if state in ('picked', 'partly'):
            git(folder, 'cherry-pick', branch)
        if state == 'merged':
            git(folder, 'merge', '-q', '--no-ff', '-m', 'merge', branch)
        if state == 'partly':
            commit(wt, 'more', {'y.txt': 'y'})
        process = None
        pid = {'ours': os.getpid()}.get(owner)
        if owner in ('other', 'gone'):
            process = subprocess.Popen(['sleep', '60'] if owner == 'other' else ['true'])
            pid = process.pid
            if owner == 'gone':
                process.wait()
            else:
                self.addCleanup(process.wait)
                self.addCleanup(process.kill)
        if owner == 'nopid':
            git(folder, 'worktree', 'lock', wt)
        elif owner != 'none':
            git(folder, 'worktree', 'lock', '--reason', f'claude agent agent-0123abcd (pid {pid} start x)', wt)
        return guard_git.check(bash(command.format(wt=wt), folder), Project(folder))

    def test_cases(self):
        for name, owner, state, command, expected, options in CLEANUP:
            with self.subTest(name):
                self.assertEqual(self.case(owner, state, command, options).decision, expected)

if __name__ == '__main__':
    unittest.main()
