"""run.py: the entry point of every hook (stdin JSON in, a decision out) and flow.conf reading."""
import contextlib
import io
import json
import os
import subprocess
import sys
import unittest
from unittest.mock import patch

import run as entry
from flowlib.conf import Project
from run import run
from tests.support import HOOKS_DIR, TempDirs, bash, init_repo, run_broken, write

GUARDS = {'guard_main': 'deny', 'gate_files': 'deny', 'guard_git': 'ask', 'guard_images': 'ask'}
OTHER_HOOKS = ('approve', 'verifier', 'tdd_guard', 'check_language')


class RunTest(TempDirs):
    def test_a_guard_that_cannot_read_its_input_does_not_let_the_call_through(self):
        folder = self.tmp()
        init_repo(folder)
        for name, expected in GUARDS.items():
            with self.subTest(name):
                self.assertEqual(run_broken(name, Project(folder)).decision, expected)

    def test_a_hook_that_is_not_a_guard_answers_nothing_when_it_cannot_run(self):
        folder = self.tmp()
        init_repo(folder)
        for name in (*OTHER_HOOKS, 'no_such_hook'):
            with self.subTest(name):
                self.assertEqual(run_broken(name, Project(folder)).decision, 'none')

    def test_a_guard_whose_module_cannot_be_loaded_does_not_let_the_call_through(self):
        folder = self.tmp()
        init_repo(folder)
        for name, expected in (*GUARDS.items(), ('approve', 'none'), ('verifier', 'none')):
            with self.subTest(name), patch('importlib.import_module', side_effect=SyntaxError('broken')), \
                    contextlib.redirect_stderr(io.StringIO()):
                self.assertEqual(run(name, [], '{}', Project(folder)).decision, expected)

    def test_a_crash_before_the_hook_runs_is_answered_by_the_entry_point(self):
        folder = self.tmp()
        init_repo(folder)
        env = {**os.environ, 'CLAUDE_PROJECT_DIR': folder, 'PYTHONPATH': ''}
        done = subprocess.run([sys.executable, '-c', 'import sys; sys.argv = ["run.py", "guard_git"]; '
                               'import builtins; real = builtins.__import__\n'
                               'def broken(name, *a, **k):\n'
                               '    if name == "flowlib.conf": raise ImportError("broken")\n'
                               '    return real(name, *a, **k)\n'
                               'builtins.__import__ = broken\n'
                               f'sys.path.insert(0, {HOOKS_DIR!r}); import run; run.main()'],
                              input='{}', capture_output=True, text=True, env=env)
        self.assertEqual(json.loads(done.stdout)['hookSpecificOutput']['permissionDecision'], 'ask')

    def test_an_older_python_is_refused_by_a_guard_with_the_requirement_named(self):
        out = io.StringIO()
        with patch.object(entry.sys, 'version_info', (3, 9, 6)), patch('shutil.which', return_value=None), \
                contextlib.redirect_stdout(out), self.assertRaises(SystemExit):
            entry.require_python('guard_git')
        decision = json.loads(out.getvalue())['hookSpecificOutput']
        self.assertEqual((decision['permissionDecision'], 'needs Python 3.12' in decision['permissionDecisionReason'].replace('need ', 'needs ')),
                         ('ask', True))

    def test_an_older_python_hands_over_to_python_3_12_when_there_is_one(self):
        with patch.object(entry.sys, 'version_info', (3, 9, 6)), patch('shutil.which', return_value='/x/python3.12'), \
                patch('os.execv', side_effect=RuntimeError('the process was replaced')) as execv, \
                patch.dict(os.environ, {}, clear=False), self.assertRaises(RuntimeError):
            os.environ.pop('FLOW_HOOK_RELAUNCHED', None)
            entry.require_python('guard_git')
        self.assertEqual(execv.call_args.args[0], '/x/python3.12')

    def test_python_3_12_goes_on_without_a_relaunch(self):
        with patch('os.execv') as execv:
            entry.require_python('guard_git')
        execv.assert_not_called()

    def test_the_command_line_entry_prints_the_decision_as_json(self):
        folder = self.tmp()
        init_repo(folder)
        done = subprocess.run([sys.executable, os.path.join(HOOKS_DIR, 'run.py'), 'guard_git'],
                              input=json.dumps(bash('git commit -m x', folder)), capture_output=True, text=True,
                              env={**os.environ, 'CLAUDE_PROJECT_DIR': folder})
        decision = json.loads(done.stdout)['hookSpecificOutput']
        self.assertEqual((done.returncode, decision['permissionDecision']), (0, 'deny'))

    def test_an_exit_code_of_2_carries_the_reason_on_stderr(self):
        folder = self.tmp()
        init_repo(folder)
        write(f'{folder}/a.md', ''.join(chr(code) for code in (0x41F, 0x440)) + '\n')
        done = subprocess.run([sys.executable, os.path.join(HOOKS_DIR, 'run.py'), 'check_language', 'a.md'],
                              capture_output=True, text=True, env={**os.environ, 'CLAUDE_PROJECT_DIR': folder})
        self.assertEqual((done.returncode, 'a.md:1' in done.stderr), (2, True))


class ConfTest(TempDirs):
    def test_values_are_read_with_their_quotes_and_defaults_fill_the_rest(self):
        folder = self.tmp()
        write(f'{folder}/.claude/flow.conf',
              "# a comment\nMAIN_BRANCH=trunk\nIGNORED_DIRS=\"dist build\"\nSRC_PATTERN='^(a|b)/src/'  # why\nLANGUAGE_IGNORE=''\n")
        conf = Project(folder).conf
        self.assertEqual((conf['MAIN_BRANCH'], conf['IGNORED_DIRS'], conf['SRC_PATTERN'], conf['LANGUAGE_IGNORE'],
                          conf['TRANSLATIONS_DIR']), ('trunk', 'dist build', '^(a|b)/src/', '', 'locales'))

    def test_a_project_without_flow_conf_uses_the_defaults(self):
        self.assertEqual(Project(self.tmp()).main, 'main')


if __name__ == '__main__':
    unittest.main()
