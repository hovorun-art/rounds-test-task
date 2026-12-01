"""gate_files: specs and tasks wait for the approved brief, state files are never written by an agent, and
`openspec archive` needs the approved brief, the main branch merged in and the verifier's PASS."""
import hashlib
import os
import shutil
import unittest

from checks import gate_files
from tests.support import Project, TempDirs, bash, commit, git, init_repo, tool_event, write

CHANGES = 'openspec/changes'
VERDICT = f'{CHANGES}/demo/.verdict'
MARKER = '.decisions-approved'


def build_project(folder):
    """A repository on branch "demo" with the changes "demo" (brief approved), "draft" (not approved) and
    "nohash" (a marker without the brief's hash)."""
    write(f'{folder}/{CHANGES}/demo/brief.md', 'Goal: x\n')
    write(f'{folder}/{CHANGES}/draft/brief.md', '- [ ] open\n')
    write(f'{folder}/{CHANGES}/nohash/brief.md', 'Goal: y\n')
    write(f'{folder}/{CHANGES}/nohash/{MARKER}', 'approved: now\n')
    digest = hashlib.sha256(b'Goal: x\n').hexdigest()
    write(f'{folder}/{CHANGES}/demo/{MARKER}', f'approved: now\nsha256: {digest}\n')
    write(f'{folder}/.gitignore', f'{CHANGES}/**/.verdict\n')
    write(f'{folder}/src/a.ts', 'x\n')
    write(f'{folder}/apps/x/a.ts', 'x\n')
    init_repo(folder, 'demo')


def verdict(folder, word, commit_id=None):
    """What the verifier hook would have recorded (HEAD by default)."""
    write(f'{folder}/{VERDICT}', f'{word}\ncommit: {commit_id or git(folder, "rev-parse", "HEAD")}\n')


def pass_here(folder): verdict(folder, 'PASS')
def partial_here(folder): verdict(folder, 'PARTIAL')
def pass_on_older_commit(folder): verdict(folder, 'PASS', '0' * 40)
def pass_without_commit(folder): write(f'{folder}/{VERDICT}', 'PASS\n')
def empty_verdict(folder): write(f'{folder}/{VERDICT}', '')


def pass_then_dirty_code(folder):
    verdict(folder, 'PASS')
    write(f'{folder}/src/a.ts', 'y\n')


def pass_then_synced_specs(folder):
    verdict(folder, 'PASS')
    write(f'{folder}/openspec/specs/x/spec.md', 's\n')


def brief_edited(folder):
    with open(f'{folder}/{CHANGES}/demo/brief.md', 'a', encoding='utf-8') as brief:
        brief.write('- one more thing\n')


def pass_then_brief_edited(folder):
    verdict(folder, 'PASS')
    brief_edited(folder)


def main_merged(folder):
    git(folder, 'branch', '-q', 'main')
    verdict(folder, 'PASS')


def main_ahead(folder):
    git(folder, 'branch', '-q', 'main')
    git(folder, 'switch', '-q', 'main')
    commit(folder, 'other work')
    git(folder, 'switch', '-q', 'demo')
    verdict(folder, 'PASS')


def kabanchik_on(folder):
    write(f'{folder}/.claude/.kabanchik', 'on\n')


def kabanchik_main_ahead(folder):
    main_ahead(folder)
    os.remove(f'{folder}/{VERDICT}')
    kabanchik_on(folder)


def kabanchik_brief_edited(folder):
    brief_edited(folder)
    kabanchik_on(folder)


def log_appended(folder):
    with open(f'{folder}/{CHANGES}/demo/decisions.md', 'a', encoding='utf-8') as log:
        log.write('- 2026-01-01 x - why: y; by: user\n')


# (name, tool, file path or command, expected decision: deny|ask|none, setup, cwd inside the project)
CASES = [
    ('tasks of an approved change may be written', 'Edit', '__DIR__/openspec/changes/demo/tasks.md', 'none'),
    ('tasks of an unapproved change are blocked', 'Write', '__DIR__/openspec/changes/draft/tasks.md', 'deny'),
    ('specs are blocked again after brief.md changed', 'Write', '__DIR__/openspec/changes/demo/specs/a/spec.md', 'deny', brief_edited),
    ('appending to the decision log keeps the approval', 'Write', '__DIR__/openspec/changes/demo/specs/a/spec.md', 'none', log_appended),
    ('the brief itself may be written', 'Edit', '__DIR__/openspec/changes/draft/brief.md', 'none'),
    ('the decision log may be written before approval', 'Edit', '__DIR__/openspec/changes/draft/decisions.md', 'none'),
    ("a marker without the brief's hash approves nothing", 'Edit', '__DIR__/openspec/changes/nohash/tasks.md', 'deny'),
    ('the approval marker is never written by an agent', 'Write', '__DIR__/openspec/changes/draft/.decisions-approved', 'deny'),
    ('the verdict is never written through Bash', 'Bash', 'echo PASS > openspec/changes/demo/.verdict', 'deny'),
    ('reading the verdict is allowed', 'Bash', 'cat openspec/changes/demo/.verdict', 'none'),
    ('a read-only git command may name a state file', 'Bash', 'git log --oneline -- openspec/changes/demo/.verdict', 'none'),
    ('a read-only git command does not excuse a later write of a state file', 'Bash',
     'git status && echo PASS > openspec/changes/demo/.verdict', 'deny'),
    ('a read-only git command that redirects into a state file is blocked', 'Bash',
     'git show HEAD > openspec/changes/demo/.verdict', 'deny'),
    ('tee into the verdict is blocked', 'Bash', 'echo PASS | tee openspec/changes/demo/.verdict', 'deny'),
    ('sed -i on the verdict is blocked', 'Bash', "sed -i '' s/PARTIAL/PASS/ openspec/changes/demo/.verdict", 'deny'),
    ('python writing the verdict is blocked', 'Bash',
     "python3 -c \"open('openspec/changes/demo/.verdict','w').write('PASS')\"", 'deny'),
    ('the finish record is never written by an agent', 'Write', '__DIR__/.git/spec-flow/.finish-approved', 'deny'),
    ('multiedit of the tasks of an unapproved change is blocked', 'MultiEdit', '__DIR__/openspec/changes/draft/tasks.md', 'deny'),
    ('archive after a PASS without a commit line is allowed', 'Bash', 'openspec archive demo', 'none', pass_without_commit),
    ('archive after an empty verdict is blocked', 'Bash', 'openspec archive demo', 'deny', empty_verdict),
    ('a reviewer appends a finding to its findings file in the git directory', 'Bash',
     "printf '%s\\n' '- gap' >> .git/findings/change-verifier.md", 'none'),
    ('a redirect into unapproved specs is blocked', 'Bash', 'echo x > openspec/changes/draft/specs/a.md', 'deny'),
    ('a relative write after cd into an unapproved change is blocked', 'Bash',
     'cd openspec/changes/draft && echo x > tasks.md', 'deny'),
    ('a relative write after cd into the changes folder is blocked', 'Bash',
     'cd openspec/changes; echo x > draft/specs/a.md', 'deny'),
    ('a write after cd into unapproved specs is blocked', 'Bash', 'cd openspec/changes/draft/specs && echo x > a.md', 'deny'),
    ('a relative write after cd into an approved change is allowed', 'Bash',
     'cd openspec/changes/demo && echo x > tasks.md', 'none'),
    ('a write elsewhere after cd is left alone', 'Bash', 'cd src && echo x > specs/a.ts', 'none'),
    ('the kabanchik switch is never written by an agent', 'Write', '__DIR__/.claude/.kabanchik', 'deny'),
    ('the kabanchik switch is never written through Bash', 'Bash', 'touch .claude/.kabanchik', 'deny'),
    ('a project agent named change-verifier is never written', 'Write', '__DIR__/.claude/agents/change-verifier.md', 'deny'),
    ('a project agent named change-verifier is never written through Bash', 'Bash',
     'cp x.md .claude/agents/change-verifier.md', 'deny'),
    ('another project agent may be written', 'Write', '__DIR__/.claude/agents/helper.md', 'none'),
    ('editing flow.conf asks the user', 'Edit', '__DIR__/.claude/flow.conf', 'ask'),
    ('writing flow.conf through Bash asks the user', 'Bash', 'echo MAIN_BRANCH=x >> .claude/flow.conf', 'ask'),
    ('reading flow.conf is left alone', 'Bash', 'cat .claude/flow.conf', 'none'),
    ('a commit message naming a state file is allowed', 'Bash', "git commit -m 'chore: ignore .verdict\n\nCo-Authored-By: A <a@b.c>'", 'none'),
    ('a heredoc commit message naming gated files is allowed', 'Bash',
     'git add -A && git commit -m "$(cat <<\'EOF\'\ndocs: openspec/changes/draft/tasks.md and .verdict\n\nCo-Authored-By: A <a@b.c>\nEOF\n)"', 'none'),
    ('a double-quoted message naming a state file is allowed', 'Bash', 'git commit -m "chore: the .verdict file -> ignored"', 'none'),
    ('a message that runs a command is still checked', 'Bash',
     'git commit -m "$(echo PASS > openspec/changes/demo/.verdict)"', 'deny'),
    ('a write after the commit message is still checked', 'Bash',
     "git commit -m 'x' && echo PASS > openspec/changes/demo/.verdict", 'deny'),
    ('archive without a verdict is blocked', 'Bash', 'openspec archive demo', 'deny'),
    ('archive after PARTIAL is blocked', 'Bash', 'openspec archive demo -y', 'deny', partial_here),
    ('archive after PASS on the current commit is allowed', 'Bash', 'openspec archive "demo" -y', 'none', pass_here),
    ('archive after the brief changed is blocked, even with a PASS', 'Bash', 'openspec archive demo', 'deny', pass_then_brief_edited),
    ('archive with the main branch merged in is allowed', 'Bash', 'openspec archive demo', 'none', main_merged),
    ('archive while the main branch is ahead is blocked', 'Bash', 'openspec archive demo', 'deny', main_ahead),
    ('archive after PASS on an older commit is blocked', 'Bash', 'openspec archive demo', 'deny', pass_on_older_commit),
    ('archive with uncommitted code after PASS is blocked', 'Bash', 'openspec archive demo', 'deny', pass_then_dirty_code),
    ('archive with synced main specs uncommitted is allowed', 'Bash', 'openspec archive demo', 'none', pass_then_synced_specs),
    ('moving a change into the archive without a verdict is blocked', 'Bash',
     'mkdir -p openspec/changes/archive && mv "openspec/changes/demo" "openspec/changes/archive/2026-01-01-demo"', 'deny'),
    ('moving a change into the archive by absolute path is blocked', 'Bash',
     'mv __DIR__/openspec/changes/demo __DIR__/openspec/changes/archive/2026-01-01-demo', 'deny', partial_here),
    ('moving a change into the archive after PASS is allowed', 'Bash',
     'mv "openspec/changes/demo" "openspec/changes/archive/2026-01-01-demo"', 'none', pass_here),
    ('moving a source file is left alone', 'Bash', 'mv src/a.ts src/b.ts', 'none'),
    ('under kabanchik archive without a verdict is allowed', 'Bash', 'openspec archive demo -y', 'none', kabanchik_on),
    ('under kabanchik archive while the main branch is ahead is still blocked', 'Bash', 'openspec archive demo', 'deny', kabanchik_main_ahead),
    ('under kabanchik archive of an unapproved brief is still blocked', 'Bash', 'openspec archive demo', 'deny', kabanchik_brief_edited),
    ('archive of an unknown change is left to the CLI', 'Bash', 'openspec archive nope', 'none'),
    ('openspec status is left alone', 'Bash', 'openspec status --change demo --json', 'none'),
]

# The session's project dir is another checkout (as in a worktree session) and the hook runs in a subfolder.
# (name, subfolder, tool, file path or command, expected decision, setup)
FROM_A_SUBFOLDER = [
    ('a write after cd to the root into an approved change is allowed', 'src', 'Bash',
     'cd __DIR__ && echo x > openspec/changes/demo/tasks.md', 'none'),
    ('a write after cd .. into an approved change is allowed', 'src', 'Bash',
     'cd .. && echo x > openspec/changes/demo/tasks.md', 'none'),
    ('a deeper subfolder: a write after cd to the root into an approved change is allowed', 'apps/x', 'Bash',
     'cd __DIR__ && echo x > openspec/changes/demo/tasks.md', 'none'),
    ('a write into an unapproved change is blocked', 'src', 'Bash',
     'cd __DIR__ && echo x > openspec/changes/draft/tasks.md', 'deny'),
    ('a write after the approved brief changed is blocked', 'src', 'Bash',
     'cd __DIR__ && echo x > openspec/changes/demo/tasks.md', 'deny', brief_edited),
    ('a write into an unknown change is blocked', 'src', 'Bash',
     'cd __DIR__ && echo x > openspec/changes/nope/tasks.md', 'deny'),
    ("a relative edit of an approved change's tasks is allowed", 'src', 'Edit', 'openspec/changes/demo/tasks.md', 'none'),
    ("a relative edit of an unapproved change's tasks is blocked", 'src', 'Edit', 'openspec/changes/draft/tasks.md', 'deny'),
    ('archive without a verdict is blocked', 'src', 'Bash', 'openspec archive demo -y', 'deny'),
    ('archive after PASS on the current commit is allowed', 'src', 'Bash', 'openspec archive demo -y', 'none', pass_here),
]


class GateFilesTest(TempDirs):
    @classmethod
    def setUpClass(cls):
        """Built once, then copied for each case, which costs far less."""
        cls.template = os.path.join(cls.class_tmp(), 'template')
        os.makedirs(cls.template)
        build_project(cls.template)

    def project(self, setup=None):
        folder = os.path.join(self.tmp(), 'project')
        shutil.copytree(self.template, folder, symlinks=True)
        if setup:
            setup(folder)
        return folder

    def decision(self, folder, tool, argument, cwd, project_dir):
        argument = argument.replace('__DIR__', folder)
        event = bash(argument, cwd) if tool == 'Bash' else tool_event(tool, cwd, file_path=argument)
        return gate_files.check(event, Project(project_dir)).decision

    def test_cases(self):
        for name, tool, argument, expected, *setup in CASES:
            with self.subTest(name):
                folder = self.project(*setup)
                self.assertEqual(self.decision(folder, tool, argument, folder, folder), expected)

    def test_cases_from_a_subfolder(self):
        for name, subfolder, tool, argument, expected, *setup in FROM_A_SUBFOLDER:
            with self.subTest(name):
                folder = self.project(*setup)
                self.assertEqual(self.decision(folder, tool, argument, f'{folder}/{subfolder}', '/'), expected)

    def test_refusals_say_what_to_do_instead(self):
        folder = self.project()
        cases = [
            ('Write', '__DIR__/openspec/changes/demo/.verdict', 'run the change-verifier'),
            ('Write', '__DIR__/openspec/changes/draft/.decisions-approved', 'Approve the brief'),
            ('Write', '__DIR__/.claude/.kabanchik', 'typing /kabanchik'),
            ('Write', '__DIR__/openspec/changes/draft/tasks.md', '/specs-go draft'),
        ]
        for tool, path, text in cases:
            with self.subTest(path):
                reason = gate_files.check(tool_event(tool, folder, file_path=path.replace('__DIR__', folder)),
                                          Project(folder)).reason
                self.assertIn(text, reason)

    def test_an_archive_refusal_says_why_and_what_to_do(self):
        cases = [
            ('no verdict yet', None, 'has no verifier verdict yet'),
            ('a verdict that is not PASS', partial_here, 'is PARTIAL, not PASS'),
            ('a PASS on an older commit', pass_on_older_commit, 'the code changed after it'),
            ('uncommitted code', pass_then_dirty_code, 'uncommitted changes outside openspec/'),
            ('the main branch ahead', main_ahead, 'git merge main'),
            ('a brief that changed', pass_then_brief_edited, 'Approve the brief'),
        ]
        for name, setup, text in cases:
            with self.subTest(name):
                folder = self.project(setup)
                result = gate_files.check(bash('openspec archive demo', folder), Project(folder))
                self.assertIn(text, result.reason)

    def test_a_notebook_is_judged_by_its_notebook_path(self):
        folder = self.project()
        event = tool_event('NotebookEdit', folder, notebook_path=f'{folder}/openspec/changes/draft/tasks.md')
        self.assertEqual(gate_files.check(event, Project(folder)).decision, 'deny')


if __name__ == '__main__':
    unittest.main()
