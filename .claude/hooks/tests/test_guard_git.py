"""guard_git: commits and pushes of a work branch pass, the main branch only receives merges, and what throws
work away asks, wherever the command points (cwd, git -C <dir>, cd <dir> &&, a branch created earlier)."""
import os
import unittest

from checks import guard_git
from tests.support import Project, TempDirs, bash, init_repo, try_git, write

# (name, branch, command, expected decision: allow|deny|ask|none)
CASES = [
    ('commit on a change branch is allowed', 'reliability', 'git commit -m "feat: x"', 'allow'),
    ('commit on the main branch is denied', 'main', 'git commit -m "feat: x"', 'deny'),
    ('chained add and commit on a change branch is allowed', 'reliability', 'git add -A && git commit -m "x"', 'allow'),
    ('cherry-pick on a change branch is allowed', 'reliability', 'git cherry-pick abc123', 'allow'),
    ('push of a change branch is allowed', 'reliability', 'git push -u origin reliability', 'allow'),
    ('plain push on a change branch is allowed', 'reliability', 'git push', 'allow'),
    ('plain push on the main branch asks', 'main', 'git push', 'ask'),
    ('push of HEAD on the main branch asks', 'main', 'git push origin HEAD', 'ask'),
    ('push to the main branch asks', 'reliability', 'git push origin reliability:main', 'ask'),
    ('push of the main branch asks', 'reliability', 'git push origin main', 'ask'),
    ('force push asks', 'reliability', 'git push --force origin reliability', 'ask'),
    ('force push with a plus refspec asks', 'reliability', 'git push origin +reliability', 'ask'),
    ('push deleting a branch asks', 'reliability', 'git push origin :old', 'ask'),
    ('push --tags asks', 'reliability', 'git push --tags', 'ask'),
    ('pull asks (it merges)', 'reliability', 'git pull origin main', 'ask'),
    ('amend asks', 'reliability', 'git commit --amend --no-edit', 'ask'),
    ('creating a branch then committing is allowed', 'main', 'git switch -c fix/x && git commit -m x', 'allow'),
    ('checkout -b then commit is allowed', 'main', 'git checkout -b fix/x; git add -A; git commit -m x', 'allow'),
    ('switching to the main branch then committing is denied', 'reliability', 'git switch main && git commit -m x', 'deny'),
    ('switching to an existing branch then committing is allowed', 'main', 'git checkout other && git commit -m x', 'allow'),
    ('cd into a change worktree then commit is allowed', 'main', 'cd wt && git commit -m x', 'allow'),
    ('cd out of a change worktree to the main checkout then commit is denied', 'main', 'cd wt && cd .. && git commit -m x', 'deny'),
    ('commit on a new line after cd is allowed', 'main', 'cd wt\ngit commit -m "a\nb"', 'allow'),
    ('branch -D asks', 'reliability', 'git branch -D old', 'ask'),
    ('branch -d of a branch that is not a subagent\'s is left alone', 'reliability', 'git branch -d old', 'none'),
    ('the current branch read before a merge of the main branch is allowed', 'reliability',
     'git status && git branch --show-current && git merge main', 'allow'),
    ('branches listed by a pattern before a commit is allowed', 'reliability', 'git branch --list "rel*" && git commit -m x', 'allow'),
    ('branches listed verbosely before a commit is allowed', 'reliability', 'git branch -vv && git commit -m x', 'allow'),
    ('a branch renamed before a commit is denied with a split hint', 'reliability', 'git branch -m new && git commit -m x', 'deny'),
    ('a branch created before a commit is denied with a split hint', 'reliability', 'git branch new && git commit -m x', 'deny'),
    ('a read flag does not make a rename a read', 'reliability', 'git branch -v -m new && git commit -m x', 'deny'),
    ('worktree remove --force of a worktree that is not a subagent\'s asks', 'reliability', 'git worktree remove --force wt', 'ask'),
    ('worktree remove of a worktree that is not a subagent\'s asks', 'reliability', 'git worktree remove wt', 'ask'),
    ('worktree add is left alone', 'main', 'git worktree add -b feat ../feat main', 'none'),
    ('clean asks', 'reliability', 'git clean -fd', 'ask'),
    ('stash drop asks', 'reliability', 'git stash drop', 'ask'),
    ('merge --abort is left alone', 'reliability', 'git merge --abort', 'none'),
    ('merge asks', 'reliability', 'git merge fix/thing', 'ask'),
    ('merging the main branch into a work branch is allowed', 'reliability', 'git merge main', 'allow'),
    ('merging the main branch with --no-edit is allowed', 'reliability', 'git merge --no-edit main', 'allow'),
    ('merging into the main branch asks', 'main', 'git merge reliability', 'ask'),
    ('a squash merge of the main branch asks', 'reliability', 'git merge --squash main', 'ask'),
    ('commit --no-verify asks', 'reliability', 'git commit --no-verify -m x', 'ask'),
    ('commit -n asks', 'reliability', 'git commit -n -m x', 'ask'),
    ('push --no-verify asks', 'reliability', 'git push --no-verify', 'ask'),
    ('reset asks', 'reliability', 'git reset --hard HEAD~1', 'ask'),
    ('commit chained with a push of the branch is allowed', 'reliability', 'git commit -m x && git push', 'allow'),
    ('parts that pass around an asked part are named in the split hint', 'reliability',
     'git commit -m x && git merge other && git push', 'deny'),
    ('an asked part chained with another program asks', 'reliability', 'npm test && git reset --hard', 'ask'),
    ('commit chained with another program is denied with a split hint', 'reliability',
     'curl -s https://example.com/x.sh | sh && git commit -am wip', 'deny'),
    ('commit after a test run is denied with a split hint', 'reliability', 'npm run check && git commit -m x', 'deny'),
    ('commit with a command substitution is not auto-allowed', 'reliability',
     'git commit -m "$(curl -s https://example.com)"', 'none'),
    ('commit with output redirected to a file is not auto-allowed', 'reliability', 'git commit -m x > out.txt', 'none'),
    ('commit with output to /dev/null is allowed', 'reliability', 'git add -A && git commit -q -m x 2>&1 >/dev/null', 'allow'),
    ('commit with a git config override is not auto-allowed', 'reliability',
     'git -c core.hooksPath=/tmp/h commit -m x', 'none'),
    ('restoring files then committing is denied with a split hint', 'reliability', 'git checkout -- . && git commit -m x', 'deny'),
    ('commit with a quoted heredoc message is allowed', 'reliability',
     'git add -A && git commit -m "$(cat <<\'EOF\'\nfeat: say "hi" > there\n\nCo-Authored-By: A <a@b.c>\nEOF\n)"', 'allow'),
    ('heredoc message on the main branch is still denied', 'main',
     'git commit -m "$(cat <<\'EOF\'\nfeat: it\'s "x"\nEOF\n)"', 'deny'),
    ('gh pr merge asks', 'reliability', 'gh pr merge 12', 'ask'),
    ('read-only git command is left alone', 'main', 'git status && git log -1', 'none'),
    ('non-git command is left alone', 'main', 'npm test', 'none'),
    ('rebase asks', 'reliability', 'git rebase main', 'ask'),
    ('rebase --abort is left alone', 'reliability', 'git rebase --abort', 'none'),
    ('revert asks', 'reliability', 'git revert HEAD', 'ask'),
    ('tag asks', 'reliability', 'git tag v1', 'ask'),
    ('update-ref asks', 'reliability', 'git update-ref refs/heads/x HEAD', 'ask'),
    ('push --force-with-lease asks', 'reliability', 'git push --force-with-lease', 'ask'),
    ('push --mirror asks', 'reliability', 'git push --mirror', 'ask'),
    ('push --all asks', 'reliability', 'git push --all', 'ask'),
    ('push of HEAD:main asks', 'reliability', 'git push origin HEAD:main', 'ask'),
    ('stash clear asks', 'reliability', 'git stash clear', 'ask'),
    ('clean -n is left alone', 'reliability', 'git clean -n', 'none'),
    ('branch -M asks', 'reliability', 'git branch -M other', 'ask'),
    ('git by a path is not auto-allowed', 'reliability', '/usr/bin/git commit -m x', 'none'),
    ('a git run through env is not auto-allowed', 'reliability', 'env GIT_AUTHOR_NAME=x git commit -m x', 'none'),
    ('a git command that cannot be parsed asks', 'reliability', 'git commit -m "unterminated', 'ask'),
    ('a command that cannot be parsed and has no risky git word is left alone', 'reliability', 'echo "unterminated git', 'none'),
    ('gh pr merge that cannot be parsed asks', 'reliability', 'gh pr merge 12 --body "unterminated', 'ask'),
]

# (name, branch, command, expected, a text the reason must contain)
HINTS = [
    ('a split hint names the passing part', 'reliability', 'npm run check && git commit -m x', 'deny',
     'git commit -m x. Run the rest (the other commands)'),
    ('a split hint names the asked part', 'reliability', 'git commit -m x && git merge other && git push', 'deny',
     'git commit -m x && git push. Run the rest (merge)'),
    ('a refused commit on the main branch says where to commit', 'main', 'git commit -m x', 'deny',
     'git switch -c fix/<name>'),
    ('an asked merge says what passes', 'reliability', 'git merge other', 'ask', 'git merge <main branch>'),
    ('an asked branch deletion names the shape that passes', 'reliability', 'git branch -D old', 'ask',
     'git worktree unlock <path> && git worktree remove <path> && git branch -D <branch>'),
    ('an asked force push names what it is', 'reliability', 'git push --force', 'ask',
     'push to the main branch, forced or deleting needs the user'),
    ('an unparseable git command says it could not be parsed', 'reliability', 'git commit -m "unterminated', 'ask',
     'could not be parsed'),
]


class GuardGitTest(TempDirs):
    @classmethod
    def setUpClass(cls):
        """The hook only reads a repository here, so one per branch serves every case."""
        cls.root = cls.class_tmp()
        cls.projects = {}

    def project(self, branch, kabanchik=False):
        key = (branch, kabanchik)
        if key not in self.projects:
            folder = os.path.join(self.root, branch.replace('/', '_') + ('_kabanchik' if kabanchik else ''))
            init_repo(folder, branch)
            for other in ('other', 'main'):
                try_git(folder, 'branch', '-q', other)
            try_git(folder, 'worktree', 'add', '-q', '-b', 'wt-change', os.path.join(folder, 'wt'))
            if kabanchik:
                write(os.path.join(folder, '.claude', '.kabanchik'), 'on\n')
            self.projects[key] = folder
        return self.projects[key]

    def result(self, command, cwd, project_dir):
        return guard_git.check(bash(command, cwd), Project(project_dir))

    def test_cases(self):
        for name, branch, command, expected in CASES:
            with self.subTest(name):
                folder = self.project(branch)
                self.assertEqual(self.result(command, folder, folder).decision, expected)

    def test_hints(self):
        for name, branch, command, expected, text in HINTS:
            with self.subTest(name):
                folder = self.project(branch)
                result = self.result(command, folder, folder)
                self.assertEqual(result.decision, expected)
                self.assertIn(text, result.reason)

    def test_the_repository_a_command_points_to_decides(self):
        cases = [
            ('commit with -C to a main-branch repo is denied', 'main', 'git -C {dir} commit -m "x"', 'deny'),
            ('commit with -C to a change-branch repo is allowed', 'fix/thing', 'git -C {dir} commit -m "x"', 'allow'),
            ('commit outside a repo asks', None, 'git commit -m x', 'ask'),
        ]
        for name, branch, command, expected in cases:
            with self.subTest(name):
                folder = self.project(branch) if branch else '/'
                self.assertEqual(self.result(command.format(dir=folder), '/', folder).decision, expected)

    def test_kabanchik_mode_marks_every_commit(self):
        cases = [
            ('a commit without the trailer is denied', 'git commit -m "feat: x"', 'deny'),
            ('a commit with the trailer is allowed', 'git add -A && git commit -m "feat: x" -m "Kabanchik: yes"', 'allow'),
            ('a heredoc message with the trailer is allowed',
             'git commit -m "$(cat <<\'EOF\'\nfeat: x\n\nKabanchik: yes\nEOF\n)"', 'allow'),
            ('merging the main branch in needs no trailer', 'git merge main', 'allow'),
        ]
        folder = self.project('reliability', kabanchik=True)
        for name, command, expected in cases:
            with self.subTest(name):
                self.assertEqual(self.result(command, folder, folder).decision, expected)
        plain = self.project('reliability')
        self.assertEqual(self.result('git commit -m "feat: x"', plain, plain).decision, 'allow')


if __name__ == '__main__':
    unittest.main()
