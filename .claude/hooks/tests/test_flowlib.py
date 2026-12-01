"""flowlib: reading a command, the files of a change, the worktrees git lists."""
import hashlib
import os
import unittest

from flowlib import change, git, shell
from tests.support import TempDirs, git as run_git, init_repo, write


BRIEF = 'Goal\n'


def digest(text):
    return hashlib.sha256(text.encode()).hexdigest()


class ShellTest(unittest.TestCase):
    def test_a_command_is_split_at_its_separators(self):
        self.assertEqual(shell.segments('git add -A && git commit -m "a b"; ls | wc'),
                         [['git', 'add', '-A'], ['git', 'commit', '-m', 'a b'], ['ls'], ['wc']])

    def test_a_newline_outside_quotes_separates_commands(self):
        self.assertEqual(shell.segments('cd a\nls'), [['cd', 'a'], ['ls']])

    def test_a_newline_inside_quotes_stays_in_the_word(self):
        self.assertEqual(shell.segments('git commit -m "a\nb"'), [['git', 'commit', '-m', 'a\nb']])

    def test_a_command_with_unbalanced_quotes_cannot_be_split(self):
        self.assertIsNone(shell.segments('echo "x'))

    def test_redirects_are_taken_out_with_their_file_descriptor(self):
        self.assertEqual(shell.split_redirects(['echo', 'x', '2', '>', 'err', '>>', 'log']), (['echo', 'x'], ['err', 'log']))

    def test_a_redirect_that_only_reads_is_not_a_written_file(self):
        self.assertEqual(shell.split_redirects(['cat', '<', 'in', '>&', '2']), (['cat'], []))

    def test_the_program_comes_after_assignments_and_wrappers(self):
        self.assertEqual(shell.program_and_args(['FOO=1', 'env', '/usr/bin/git', 'status']), ('git', ['status']))

    def test_a_segment_with_only_assignments_has_no_program(self):
        self.assertEqual(shell.program_and_args(['FOO=1']), (None, []))

    def test_a_heredoc_message_is_replaced_by_one_word(self):
        command = 'git commit -m "$(cat <<\'EOF\'\nfix: "x" > y\nEOF\n)"'
        self.assertEqual(shell.without_heredoc_messages(command), 'git commit -m  MESSAGE ')

    def test_arguments_are_split_into_plain_words_and_flags(self):
        self.assertEqual(shell.split_args(['-f', 'a', '--x', 'b']), (['a', 'b'], ['-f', '--x']))

    def test_a_relative_path_is_resolved_against_the_base(self):
        self.assertEqual(shell.resolve('/a/b', '../c'), '/a/c')


class ChangeTest(TempDirs):
    def change_folder(self, brief, marker=None):
        folder = os.path.join(self.tmp(), 'openspec', 'changes', 'demo')
        write(f'{folder}/brief.md', brief)
        if marker is not None:
            write(f'{folder}/.decisions-approved', marker)
        return folder

    def test_a_brief_is_approved_when_the_marker_holds_its_hash(self):
        folder = self.change_folder(BRIEF, f'sha256: {digest(BRIEF)}\n')
        self.assertTrue(change.approved(folder))

    def test_a_brief_that_changed_since_the_approval_is_not_approved(self):
        folder = self.change_folder('Goal changed\n', f'sha256: {digest(BRIEF)}\n')
        self.assertFalse(change.approved(folder))

    def test_a_marker_without_a_hash_approves_nothing(self):
        self.assertFalse(change.approved(self.change_folder('Goal\n', 'approved: now\n')))

    def test_a_change_without_a_brief_is_not_approved(self):
        self.assertFalse(change.approved(self.tmp()))

    def test_open_items_are_the_unchecked_lines(self):
        folder = self.change_folder('- [x] done\n  - [ ] open one\n- [ ] open two\n')
        self.assertEqual(change.open_items(folder), ['- [ ] open one', '- [ ] open two'])

    def test_active_changes_leave_out_the_archive(self):
        root = self.tmp()
        for name in ('demo', 'other', 'archive'):
            os.makedirs(f'{root}/openspec/changes/{name}')
        self.assertEqual(sorted(change.active(root)), ['demo', 'other'])


class GitTest(TempDirs):
    def test_worktrees_list_their_path_branch_and_lock(self):
        folder = self.tmp()
        init_repo(folder)
        run_git(folder, 'worktree', 'add', '-q', '-b', 'side', f'{folder}/wt')
        run_git(folder, 'worktree', 'lock', '--reason', 'agent (pid 7)', f'{folder}/wt')
        listed = {entry['branch']: entry for entry in git.worktrees(folder)}
        self.assertEqual((listed['main']['locked'], listed['side']['locked']), (None, 'locked agent (pid 7)'))

    def test_a_directory_that_is_not_a_repository_answers_none(self):
        self.assertEqual((git.top('/'), git.branch('/'), git.branch_exists('/', 'main')), (None, None, False))

    def test_an_empty_answer_is_not_a_failure(self):
        folder = self.tmp()
        init_repo(folder)
        self.assertEqual(git.git(folder, 'status', '--porcelain'), '')


if __name__ == '__main__':
    unittest.main()
