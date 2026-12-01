"""tdd_guard: with TDD_STRICT=1 a source file may not be edited before a test file has changed on the branch."""
import unittest

from checks import tdd_guard
from tests.support import Project, TempDirs, commit, git, init_repo, tool_event, write

STRICT = ("MAIN_BRANCH=main\nTDD_STRICT=1\nSRC_PATTERN='^(apps|packages)/[^/]+/src/'\n"
          "TEST_PATTERN='(\\.test|\\.spec)\\.|(^|/)(tests?|__tests__)/'\n")


class TddGuardTest(TempDirs):
    def project(self, conf=STRICT):
        folder = self.tmp()
        init_repo(folder, 'main', conf)
        git(folder, 'switch', '-q', '-c', 'feature')
        return folder

    def decision(self, folder, path):
        return tdd_guard.check(tool_event('Edit', folder, file_path=f'{folder}/{path}'), Project(folder))

    def test_a_source_file_is_blocked_until_a_test_file_changed(self):
        folder = self.project()
        result = self.decision(folder, 'apps/x/src/a.ts')
        self.assertEqual((result.code, 'apps/x/src/a.ts' in result.err), (2, True))

    def test_a_source_file_may_be_edited_after_a_test_file_changed(self):
        folder = self.project()
        write(f'{folder}/apps/x/src/a.test.ts', 'test\n')
        self.assertEqual(self.decision(folder, 'apps/x/src/a.ts').code, 0)

    def test_a_committed_test_file_counts_too(self):
        folder = self.project()
        commit(folder, 'test', {'apps/x/src/a.test.ts': 'test\n'})
        self.assertEqual(self.decision(folder, 'apps/x/src/a.ts').code, 0)

    def test_a_test_file_and_a_file_outside_the_source_folders_are_never_blocked(self):
        folder = self.project()
        self.assertEqual((self.decision(folder, 'apps/x/src/a.test.ts').code, self.decision(folder, 'README.md').code), (0, 0))

    def test_a_new_folder_is_judged_by_its_path(self):
        folder = self.project()
        self.assertEqual(self.decision(folder, 'packages/new/src/deep/b.ts').code, 2)

    def test_a_relative_path_is_taken_from_the_project_dir(self):
        folder = self.project()
        result = tdd_guard.check(tool_event('Edit', folder, file_path='apps/x/src/a.ts'), Project(folder))
        self.assertEqual(result.code, 2)

    def test_a_file_outside_git_is_never_blocked(self):
        folder = self.project()
        outside = self.tmp()
        self.assertEqual(tdd_guard.check(tool_event('Edit', file_path=f'{outside}/apps/x/src/a.ts'), Project(folder)).code, 0)

    def test_a_parallel_worktree_is_judged_by_its_own_branch(self):
        folder = self.project()
        git(folder, 'worktree', 'add', '-q', '-b', 'group', f'{folder}/wt')
        commit(f'{folder}/wt', 'test', {'apps/x/src/a.test.ts': 'test\n'})
        in_worktree = self.decision(folder, 'wt/apps/x/src/a.ts').code
        in_main_checkout = self.decision(folder, 'apps/x/src/a.ts').code
        self.assertEqual((in_worktree, in_main_checkout), (0, 2))

    def test_nothing_is_blocked_unless_strict_mode_is_on(self):
        folder = self.project('MAIN_BRANCH=main\nTDD_STRICT=0\n')
        self.assertEqual(self.decision(folder, 'apps/x/src/a.ts').code, 0)


if __name__ == '__main__':
    unittest.main()
