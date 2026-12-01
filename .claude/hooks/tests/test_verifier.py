"""verifier: the verdict of the change-verifier is recorded from its report, on the commit it started on."""
import json
import os
import unittest

from checks import verifier
from tests.support import Project, TempDirs, commit, git, init_repo, write

REPORT = 'All good.\n\nCHANGE: demo\nVERDICT: PASS\nGAPS:\n'
PARTIAL = 'Gaps.\n\nCHANGE: demo\nVERDICT: PARTIAL\nGAPS:\n- a gap\n'


def transcript_of(content):
    return json.dumps({'type': 'assistant', 'message': {'role': 'assistant', 'content': content}})


def hand_back(report):
    return [{'type': 'tool_use', 'name': 'SubagentHandback', 'input': {'message': report}}]


class VerifierTest(TempDirs):
    def project(self, repo=False):
        folder = self.tmp()
        write(f'{folder}/openspec/changes/demo/brief.md', 'Goal\n')
        if repo:
            init_repo(folder, 'feat')
        return folder

    def verdict(self, folder):
        try:
            with open(f'{folder}/openspec/changes/demo/.verdict', encoding='utf-8') as recorded:
                return recorded.read()
        except OSError:
            return None

    def stop(self, folder, event):
        return verifier.check({'agent_type': 'change-verifier', 'stop_hook_active': True} | event, Project(folder), 'stop')

    def test_stop_reads_the_verdict_from_the_transcript(self):
        cases = [
            ('a final text message', [{'type': 'text', 'text': REPORT}], ''),
            ('a final SubagentHandback tool call', hand_back(REPORT), ''),
            ('the hand-back report when the last message has no trailer', hand_back(REPORT), 'Report handed back.'),
        ]
        for name, content, last in cases:
            with self.subTest(name):
                folder = self.project()
                write(f'{folder}/transcript.jsonl', transcript_of(content))
                self.stop(folder, {'agent_transcript_path': f'{folder}/transcript.jsonl', 'last_assistant_message': last})
                self.assertEqual(self.verdict(folder).splitlines()[0], 'PASS')

    def test_handback_records_the_verdict_of_a_verifier_and_never_blocks(self):
        cases = [
            ('the hand-back call of a verifier', 'change-verifier', REPORT, 'PASS'),
            ('a PARTIAL verdict', 'change-verifier', PARTIAL, 'PARTIAL'),
            ('the hand-back of another agent type is ignored', 'general-purpose', REPORT, None),
            ("an agent whose type only ends like the verifier's is ignored", 'my-change-verifier', REPORT, None),
            ('a call without an agent type is ignored', '', REPORT, None),
            ('a report without a trailer records nothing', 'change-verifier', 'No trailer here.', None),
        ]
        for name, agent, report, expected in cases:
            with self.subTest(name):
                folder = self.project()
                event = {'tool_input': {'message': report}} | ({'agent_type': agent} if agent else {})
                result = verifier.check(event, Project(folder), 'handback')
                self.assertEqual((self.verdict(folder) or 'none\n').splitlines()[0], expected or 'none')
                self.assertEqual(result.out, None)

    def test_stop_does_not_block_a_background_run_that_already_handed_back(self):
        folder = self.project()
        write(f'{folder}/transcript.jsonl', transcript_of([{'type': 'text', 'text': 'working'}]))
        result = verifier.check({'agent_type': 'change-verifier', 'agent_transcript_path': f'{folder}/transcript.jsonl',
                                 'stop_hook_active': False}, Project(folder), 'stop')
        self.assertEqual(result.out, None)

    def test_stop_asks_for_the_trailer_when_the_final_message_has_none(self):
        folder = self.project()
        result = verifier.check({'agent_type': 'change-verifier', 'last_assistant_message': 'done'}, Project(folder), 'stop')
        self.assertEqual(result.out['decision'], 'block')

    def test_the_verdict_records_the_commit_and_the_gaps_in_a_git_repository(self):
        folder = self.project(repo=True)
        head = git(folder, 'rev-parse', 'HEAD')
        self.stop(folder, {'last_assistant_message': PARTIAL})
        self.assertEqual(self.verdict(folder), f'PARTIAL\ncommit: {head}\n- a gap\n')

    def test_a_commit_made_while_the_verifier_runs_is_not_covered(self):
        folder = self.project(repo=True)
        head = git(folder, 'rev-parse', 'HEAD')
        verifier.check({'agent_type': 'change-verifier', 'agent_id': 'a1'}, Project(folder), 'start')
        commit(folder, 'made while the verifier ran')
        self.stop(folder, {'agent_id': 'a1', 'last_assistant_message': REPORT})
        self.assertEqual(self.verdict(folder), f'PASS\ncommit: {head}\n')

    def test_the_task_prompt_is_not_evidence(self):
        folder = self.project()
        result = verifier.check({'agent_type': 'change-verifier'}, Project(folder), 'start')
        self.assertIn('task prompt was written by the agent whose work you are verifying', result.context)

    def test_the_verdict_lands_in_the_checkout_the_session_runs_in(self):
        for name, where, expected in [
            ('the worktree the session runs in, not the main checkout', 'worktree', 'worktree'),
            ('the project dir when the cwd is not in a git repository', 'outside-git', 'project'),
        ]:
            with self.subTest(name):
                project, worktree = self.project(), self.project()
                init_repo(worktree)
                cwd = worktree if where == 'worktree' else self.tmp()
                verifier.check({'agent_type': 'change-verifier', 'stop_hook_active': True, 'cwd': cwd,
                                'last_assistant_message': REPORT}, Project(project), 'stop')
                found = [label for label, folder in (('worktree', worktree), ('project', project))
                         if os.path.isfile(f'{folder}/openspec/changes/demo/.verdict')]
                self.assertEqual(found, [expected])


    def test_a_started_verifier_leaves_a_record_that_its_stop_removes(self):
        folder = self.project(repo=True)
        record = f'{git(folder, "rev-parse", "--absolute-git-dir")}/spec-flow/verifier-start-a1'
        verifier.check({'agent_type': 'change-verifier', 'agent_id': 'a1'}, Project(folder), 'start')
        existed = os.path.isfile(record)
        self.stop(folder, {'agent_id': 'a1', 'last_assistant_message': REPORT})
        self.assertEqual((existed, os.path.isfile(record)), (True, False))

    def test_a_report_naming_a_change_that_does_not_exist_records_nothing(self):
        folder = self.project()
        self.stop(folder, {'last_assistant_message': 'CHANGE: nope\nVERDICT: PASS\n'})
        self.assertEqual(os.path.exists(f'{folder}/openspec/changes/nope'), False)

    def test_a_pass_drops_the_gaps(self):
        folder = self.project()
        self.stop(folder, {'last_assistant_message': 'CHANGE: demo\nVERDICT: PASS\nGAPS:\n- left over\n'})
        self.assertEqual(self.verdict(folder), 'PASS\n')

    def test_a_fail_keeps_every_gap(self):
        folder = self.project()
        self.stop(folder, {'last_assistant_message': 'CHANGE: demo\nVERDICT: FAIL\nGAPS:\n- a\n- b\n'})
        self.assertEqual(self.verdict(folder), 'FAIL\n- a\n- b\n')

    def test_bold_markers_in_the_trailer_are_read(self):
        folder = self.project()
        self.stop(folder, {'last_assistant_message': '**CHANGE:** demo\n**VERDICT:** PASS\n'})
        self.assertEqual(self.verdict(folder), 'PASS\n')

    def test_the_last_verdict_line_wins(self):
        folder = self.project()
        self.stop(folder, {'last_assistant_message': 'CHANGE: demo\nVERDICT: FAIL\nCHANGE: demo\nVERDICT: PASS\n'})
        self.assertEqual(self.verdict(folder), 'PASS\n')

    def test_the_block_tells_the_verifier_the_trailer_to_end_with(self):
        folder = self.project()
        result = verifier.check({'agent_type': 'change-verifier', 'last_assistant_message': 'done'}, Project(folder), 'stop')
        self.assertIn("'VERDICT: PASS|PARTIAL|FAIL'", result.out['reason'])


if __name__ == '__main__':
    unittest.main()
