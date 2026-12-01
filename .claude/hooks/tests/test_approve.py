"""approve: the approval of a brief is recorded only from the user's own action (the typed /specs-go command, or
the "Approve the brief" option) and only when brief.md has nothing unchecked left."""
import hashlib
import os
import unittest

from checks import approve
from tests.support import Project, TempDirs, git, init_repo, write

MARKER = '.decisions-approved'


def answer(question, picked, cwd=None):
    event = {'tool_input': {'questions': [{'question': question}]}, 'tool_response': {'answers': {question: picked}}}
    if cwd:
        event['cwd'] = cwd
    return event


class ApproveTest(TempDirs):
    def project(self):
        """Change "demo" (brief ready), "draft" (an item to confirm) and "logonly" (a decision log, no brief)."""
        folder = self.tmp()
        write(f'{folder}/openspec/changes/demo/brief.md', '## Product\nGoal: x\n## To confirm\n')
        write(f'{folder}/openspec/changes/draft/brief.md', '## To confirm\n- [ ] which limit?\n')
        write(f'{folder}/openspec/changes/logonly/decisions.md', '- 2026-01-01 x - why: y\n')
        return folder

    def approved(self, folder, name='demo'):
        return os.path.isfile(f'{folder}/openspec/changes/{name}/{MARKER}')

    def prompt(self, folder, text):
        return approve.check({'prompt': text}, Project(folder), '--prompt')

    def edited(self, folder, name='demo'):
        event = {'tool_name': 'Edit', 'tool_input': {'file_path': f'{folder}/openspec/changes/{name}/brief.md'}, 'cwd': folder}
        return approve.check(event, Project(folder), '--edited')

    def test_typed_command(self):
        cases = [
            ('typed command approves a ready brief', '/specs-go demo', 'demo', True),
            ('typed command does not approve a brief with items to confirm', '/specs-go draft', 'draft', False),
            ('a decision log without a brief is never approved', '/specs-go logonly', 'logonly', False),
            ('a prompt that only mentions the command approves nothing', 'please run /specs-go demo', 'demo', False),
        ]
        for name, prompt, change, expected in cases:
            with self.subTest(name):
                folder = self.project()
                self.prompt(folder, prompt)
                self.assertEqual(self.approved(folder, change), expected)

    def test_picked_option(self):
        cases = [
            ('picking Approve the brief approves the named change', 'Approve the brief of `demo`?', 'Approve the brief', 'demo', True),
            ('another approve label approves nothing', 'Approve the decisions of `demo`?', 'Approve decisions', 'demo', False),
            ('picking Not yet approves nothing', 'Approve the brief of `demo`?', 'Not yet', 'demo', False),
            ('approval for a question that names no change is ignored', 'Approve the brief?', 'Approve the brief', 'demo', False),
            ('the option does not approve a brief with items to confirm', 'Approve the brief of `draft`?', 'Approve the brief', 'draft', False),
            ('a translated label approves nothing', 'Затвердити бриф demo?', 'Затвердити бриф', 'demo', False),  # allow-non-english
        ]
        for name, question, picked, change, expected in cases:
            with self.subTest(name):
                folder = self.project()
                approve.check(answer(question, picked), Project(folder), '--answer')
                self.assertEqual(self.approved(folder, change), expected)

    def test_editing_an_approved_brief_removes_the_approval(self):
        cases = [
            ('an edit that changes the approved brief removes the approval', 'change', False),
            ('a write that leaves the brief as approved keeps the approval', 'keep', True),
        ]
        for name, what, expected in cases:
            with self.subTest(name):
                folder = self.project()
                self.prompt(folder, '/specs-go demo')
                if what == 'change':
                    write(f'{folder}/openspec/changes/demo/brief.md', '## Product\nGoal: x\n## To confirm\n- one more thing\n')
                self.edited(folder)
                self.assertEqual(self.approved(folder), expected)

    def test_an_edit_of_another_file_keeps_the_approval(self):
        folder = self.project()
        self.prompt(folder, '/specs-go demo')
        event = {'tool_input': {'file_path': f'{folder}/openspec/changes/demo/decisions.md'}, 'cwd': folder}
        approve.check(event, Project(folder), '--edited')
        self.assertTrue(self.approved(folder))

    def test_kabanchik_switch(self):
        cases = [
            ('typed /kabanchik switches kabanchik on', ['/kabanchik'], True),
            ('typed /kabanchik on switches kabanchik on', ['/kabanchik on'], True),
            ('typed /kabanchik off switches it off again', ['/kabanchik', '/kabanchik off'], False),
            ('a prompt that only mentions the command switches nothing', ['run /kabanchik please'], False),
            ('another command switches nothing', ['/kabanchikx'], False),
        ]
        for name, prompts, expected in cases:
            with self.subTest(name):
                folder = self.project()
                for prompt in prompts:
                    self.prompt(folder, prompt)
                self.assertEqual(os.path.isfile(f'{folder}/.claude/.kabanchik'), expected)

    def test_under_kabanchik_a_written_brief_is_approved_by_the_hook(self):
        cases = [
            ('under kabanchik a written ready brief is approved', True, 'demo', False, True),
            ('under kabanchik a brief with items to confirm is not approved', True, 'draft', False, False),
            ('without kabanchik a written ready brief waits for the user', False, 'demo', False, False),
            ('under kabanchik an edited approved brief is approved again', True, 'demo', True, True),
            ('without kabanchik an edited approved brief loses the approval', False, 'demo', True, False),
        ]
        for name, kabanchik, change, was_approved, expected in cases:
            with self.subTest(name):
                folder = self.project()
                if was_approved:
                    self.prompt(folder, f'/specs-go {change}')
                    write(f'{folder}/openspec/changes/{change}/brief.md', 'Goal: x\n- one more thing\n')
                if kabanchik:
                    self.prompt(folder, '/kabanchik')
                self.edited(folder, change)
                self.assertEqual(self.approved(folder, change), expected)

    def test_a_translated_label_on_a_ready_brief_tells_the_agent_to_ask_again(self):
        cases = [
            ('a translated label on a ready brief tells the agent to ask again', 'Затвердити бриф demo?', 'Затвердити бриф', True),  # allow-non-english
            ('a question about a brief with items to confirm stays silent', 'Which limit for draft?', '10', False),
        ]
        for name, question, picked, expected in cases:
            with self.subTest(name):
                folder = self.project()
                result = approve.check(answer(question, picked), Project(folder), '--answer')
                self.assertEqual('ask it again' in result.context, expected)

    def test_the_approval_lands_in_the_checkout_the_session_runs_in(self):
        for name, where, expected in [
            ('the worktree the session runs in, not the main checkout', 'worktree', 'worktree'),
            ('the worktree when the cwd is a folder inside it', 'worktree-subfolder', 'worktree'),
            ('the project dir when the cwd is not in a git repository', 'outside-git', 'project'),
        ]:
            with self.subTest(name):
                project, worktree = self.project(), self.project()
                init_repo(worktree)
                cwd = {'worktree': worktree, 'worktree-subfolder': f'{worktree}/openspec/changes/demo',
                       'outside-git': self.tmp()}[where]
                approve.check(answer('Approve the brief of demo?', 'Approve the brief', cwd), Project(project), '--answer')
                found = [label for label, folder in (('worktree', worktree), ('project', project)) if self.approved(folder)]
                self.assertEqual(found, [expected])

    def test_the_marker_records_the_hash_of_the_approved_brief(self):
        folder = self.project()
        self.prompt(folder, '/specs-go demo')
        digest = hashlib.sha256(b'## Product\nGoal: x\n## To confirm\n').hexdigest()
        with open(f'{folder}/openspec/changes/demo/{MARKER}', encoding='utf-8') as marker:
            self.assertIn(f'sha256: {digest}', marker.read())

    def test_a_brief_with_open_items_tells_the_agent_which_are_open(self):
        folder = self.project()
        self.assertIn('which limit?', self.prompt(folder, '/specs-go draft').context)

    def test_a_change_named_like_the_start_of_another_is_told_apart(self):
        folder = self.project()
        write(f'{folder}/openspec/changes/demo-2/brief.md', 'Goal\n')
        approve.check(answer('Approve the brief of demo-2?', 'Approve the brief'), Project(folder), '--answer')
        self.assertEqual((self.approved(folder, 'demo-2'), self.approved(folder, 'demo')), (True, False))

    def finish_record(self, folder):
        try:
            with open(f'{folder}/.git/spec-flow/.finish-approved', encoding='utf-8') as record:
                return record.read().split()
        except OSError:
            return []

    def test_a_typed_finish_records_the_branch_and_its_commit(self):
        folder = self.tmp()
        init_repo(folder)
        self.prompt(folder, '/finish')
        record = self.finish_record(folder)
        self.assertEqual((record[0], record[2]), ('main', git(folder, 'rev-parse', 'HEAD')))

    def test_a_typed_finish_of_a_branch_that_does_not_exist_records_nothing(self):
        folder = self.tmp()
        init_repo(folder)
        self.prompt(folder, '/finish nope')
        self.assertEqual(self.finish_record(folder), [])


if __name__ == '__main__':
    unittest.main()
