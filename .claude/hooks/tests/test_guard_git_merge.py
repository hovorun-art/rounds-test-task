"""guard_git: only a typed /finish approves a merge into the main branch; a finished branch alone asks."""
import os
import time
import unittest

from checks import approve, guard_git
from tests.support import Project, TempDirs, bash, commit, git, init_repo, write


class MergeIntoMainTest(TempDirs):
    """A finished branch still asks: a change whose archived verdict is PASS, or a docs/ branch without code,
    is not approved by that alone; the user has to type /finish."""

    def finished_project(self, kind):
        folder = self.tmp()
        init_repo(folder)
        if kind in ('docs', 'docs-with-hook'):
            git(folder, 'switch', '-q', '-c', 'docs/x')
            files = {'docs/a.md': 'x'} | ({'.claude/hooks/h.sh': 'x'} if kind == 'docs-with-hook' else {})
            commit(folder, 'docs', files)
        else:
            git(folder, 'switch', '-q', '-c', 'done')
            verified = commit(folder, 'code', {'apps/a.ts': 'code'})
            verdict = 'PARTIAL' if kind == 'partial' else 'PASS'
            archived = {'openspec/changes/archive/2026-01-01-done/.verdict': f'{verdict}\ncommit: {verified}\n'}
            if kind == 'code-after':
                archived['apps/b.ts'] = 'more'
            commit(folder, 'archive', archived)
            if kind == 'main-moved':
                git(folder, 'switch', '-q', 'main')
                commit(folder, 'other')
                git(folder, 'switch', '-q', 'done')
        git(folder, 'switch', '-q', 'main')
        return folder

    def test_cases(self):
        cases = [
            ('merging an archived change with a PASS asks without a typed /finish', 'pass', 'done', 'ask'),
            ('merging a change whose verdict is not PASS asks', 'partial', 'done', 'ask'),
            ('merging a change with code after the verified commit asks', 'code-after', 'done', 'ask'),
            ('merging a change that lacks the latest main branch asks', 'main-moved', 'done', 'ask'),
            ('merging a docs branch asks without a typed /finish', 'docs', 'docs/x', 'ask'),
            ('merging a docs branch that changes a hook asks', 'docs-with-hook', 'docs/x', 'ask'),
        ]
        for name, kind, branch, expected in cases:
            with self.subTest(name):
                folder = self.finished_project(kind)
                result = guard_git.check(bash(f'git -C {folder} merge --no-ff {branch}', '/'), Project(folder))
                self.assertEqual(result.decision, expected)


class TypedFinishTest(TempDirs):
    """A typed /finish (approve records it) approves one merge of that branch, as it was when typed."""

    def decision(self, prompt, after=None):
        folder = self.tmp()
        init_repo(folder)
        commit(folder, 'mainline')
        worktree = os.path.join(folder, 'w')
        git(folder, 'worktree', 'add', '-q', '-b', 'work', worktree, 'main')
        commit(worktree, 'work')
        if prompt:
            approve.check({'prompt': prompt, 'cwd': worktree}, Project(folder), '--prompt')
        if after == 'merged':
            git(folder, 'merge', '-q', '--no-ff', '-m', 'merge', 'work')
            commit(worktree, 'spec', {'openspec/a.md': 'x'})
        elif after == 'code':
            commit(worktree, 'code', {'apps/a.ts': 'x'})
        elif after == 'docs':
            commit(worktree, 'docs', {'openspec/a.md': 'x', 'README.md': 'x'})
        elif after == 'main-code':
            commit(folder, 'code', {'apps/b.ts': 'x'})
            git(worktree, 'merge', '-q', '--no-edit', 'main')
        elif after == 'mixed':
            commit(worktree, 'mixed', {'apps/a.ts': 'x', 'README.md': 'x'})
        elif after == 'rewritten':
            git(worktree, 'reset', '-q', '--hard', 'HEAD~1')
            commit(worktree, 'again')
        record = os.path.join(folder, '.git', 'spec-flow', '.finish-approved')
        if after == 'expired':
            write(record, f'work {int(time.time()) - 13 * 3600} {git(folder, "rev-parse", "work")}\n')
        elif after == 'old-format':
            write(record, f'work {int(time.time())}\n')
        return guard_git.check(bash(f'git -C {folder} merge --no-ff work', worktree), Project(folder)).decision

    def test_cases(self):
        cases = [
            ('after a typed /finish the merge into the main branch is allowed', '/finish', None, 'allow'),
            ('after the reply button Run /finish the merge is allowed', 'Run /finish', None, 'allow'),
            ('a typed /finish of another branch does not approve this one', '/finish other', None, 'ask'),
            ('a prompt that only mentions /finish approves nothing', 'why did /finish ask me?', None, 'ask'),
            ('without a typed /finish the merge asks', None, None, 'ask'),
            ('a typed /finish approves only one merge', '/finish', 'merged', 'ask'),
            ('code committed after the typed /finish asks', '/finish', 'code', 'ask'),
            ('specs and docs committed after the typed /finish are allowed', '/finish', 'docs', 'allow'),
            ('code of the main branch merged in after the typed /finish is allowed', '/finish', 'main-code', 'allow'),
            ('code and docs committed together after the typed /finish asks', '/finish', 'mixed', 'ask'),
            ('a branch rewritten after the typed /finish asks', '/finish', 'rewritten', 'ask'),
            ('a typed /finish older than 12 hours approves nothing', '/finish', 'expired', 'ask'),
            ("a record without the branch's commit approves nothing", '/finish', 'old-format', 'ask'),
        ]
        for name, prompt, after, expected in cases:
            with self.subTest(name):
                self.assertEqual(self.decision(prompt, after), expected)

if __name__ == '__main__':
    unittest.main()
