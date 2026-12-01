"""guard_main: no file of the project is changed while its checkout is on the main branch."""
import os
import unittest

from checks import guard_main
from tests.support import Project, TempDirs, bash, git, init_repo, tool_event, write

# (name, branch, tool, file path or command, expected decision: deny|none)
CASES = [
    ('edit on the main branch is denied', 'main', 'Edit', '__DIR__/src/app.ts', 'deny'),
    ('writing a new file on the main branch is denied', 'main', 'Write', '__DIR__/src/new/deep.ts', 'deny'),
    ('editing docs on the main branch is denied too', 'main', 'Write', '__DIR__/CLAUDE.md', 'deny'),
    ('edit on a change branch is allowed', 'change-y', 'Edit', '__DIR__/src/app.ts', 'none'),
    ('edit in a worktree on a change branch is allowed', 'main', 'Edit', '__DIR__/wt/src/app.ts', 'none'),
    ('a git-ignored file on the main branch is allowed', 'main', 'Write', '__DIR__/.claude/settings.local.json', 'none'),
    ('a file outside any repo is allowed', 'main', 'Write', '/nonexistent-dir-for-guard-main/x.txt', 'none'),
    ('notebook edit on the main branch is denied', 'main', 'NotebookEdit', '__DIR__/src/a.ipynb', 'deny'),
    ('redirect into the checkout on the main branch is denied', 'main', 'Bash', 'echo x > src/a.ts', 'deny'),
    ('append redirect on the main branch is denied', 'main', 'Bash', 'echo x >>CLAUDE.md', 'deny'),
    ('redirect to /dev/null is allowed', 'main', 'Bash', 'ls src 2>/dev/null', 'none'),
    ('redirect outside the repo is allowed', 'main', 'Bash', 'echo x > /tmp/guard-main-test.txt', 'none'),
    ('tee into the checkout is denied', 'main', 'Bash', 'echo x | tee src/a.ts', 'deny'),
    ('sed -i on the main branch is denied', 'main', 'Bash', "sed -i '' 's/a/b/' src/a.ts", 'deny'),
    ('rm in the checkout is denied', 'main', 'Bash', 'rm -f src/a.ts', 'deny'),
    ('mkdir in the checkout is denied', 'main', 'Bash', 'mkdir -p src/feature', 'deny'),
    ('cp into the checkout is denied', 'main', 'Bash', 'cp /tmp/x src/x.ts', 'deny'),
    ('openspec new change on the main branch is denied', 'main', 'Bash', 'openspec new change add-auth', 'deny'),
    ('git rm on the main branch is denied', 'main', 'Bash', 'git rm src/a.ts', 'deny'),
    ('npm install of a package on the main branch is denied', 'main', 'Bash', 'npm install zod', 'deny'),
    ('plain npm install is allowed', 'main', 'Bash', 'npm install', 'none'),
    ('eslint --fix on the main branch is denied', 'main', 'Bash', 'npx eslint --fix src', 'deny'),
    ('writes in a change worktree after cd are allowed', 'main', 'Bash', 'cd wt && echo x > src/a.ts', 'none'),
    ('writes into a change worktree by path are allowed', 'main', 'Bash', 'echo x > wt/src/a.ts', 'none'),
    ('writes on a change branch are allowed', 'change-y', 'Bash', 'echo x > src/a.ts && rm src/b.ts', 'none'),
    ('read-only commands are allowed', 'main', 'Bash', 'git status && cat src/a.ts | grep x', 'none'),
    ('creating a branch is allowed', 'main', 'Bash', 'git switch -c fix/thing', 'none'),
    ('creating a worktree is allowed', 'main', 'Bash', 'git worktree add -b feat ../feat main', 'none'),
    ('running tests is allowed', 'main', 'Bash', 'npx vitest related --run src/a.ts', 'none'),
    ('multiedit on the main branch is denied', 'main', 'MultiEdit', '__DIR__/src/app.ts', 'deny'),
    ('a path inside .git is left alone', 'main', 'Write', '__DIR__/.git/info/exclude', 'none'),
    ('mv in the checkout is denied', 'main', 'Bash', 'mv src/a.ts src/b.ts', 'deny'),
    ('touch in the checkout is denied', 'main', 'Bash', 'touch src/new.ts', 'deny'),
    ('ln in the checkout is denied', 'main', 'Bash', 'ln -s a src/link', 'deny'),
    ('perl -pi in the checkout is denied', 'main', 'Bash', "perl -pi -e 's/a/b/' src/a.ts", 'deny'),
    ('git stash pop on the main branch is denied', 'main', 'Bash', 'git stash pop', 'deny'),
    ('prettier --write on the main branch is denied', 'main', 'Bash', 'npx prettier --write src', 'deny'),
    ('a stderr redirect into a file in the checkout is denied', 'main', 'Bash', 'make 2>err.txt', 'deny'),
    ('a command that cannot be parsed and redirects into the checkout is denied', 'main', 'Bash', 'echo "x > src/a.ts', 'deny'),
    ('a command that cannot be parsed and writes nothing is allowed', 'main', 'Bash', 'echo "x', 'none'),
]


class GuardMainTest(TempDirs):
    @classmethod
    def setUpClass(cls):
        """The hook only reads a project, so one repository per branch serves every case."""
        root = cls.class_tmp()
        cls.projects = {}
        for branch in ('main', 'change-y'):
            folder = os.path.join(root, branch)
            write(os.path.join(folder, '.gitignore'), 'node_modules/\n.claude/settings.local.json\n')
            write(os.path.join(folder, 'src', 'app.ts'), 'x\n')
            init_repo(folder, branch)
            git(folder, 'worktree', 'add', '-q', '-b', 'change-x', os.path.join(folder, 'wt'))
            cls.projects[branch] = folder

    def test_cases(self):
        for name, branch, tool, argument, expected in CASES:
            with self.subTest(name):
                folder = self.projects[branch]
                argument = argument.replace('__DIR__', folder)
                event = bash(argument, folder) if tool == 'Bash' else tool_event(tool, folder, file_path=argument)
                self.assertEqual(guard_main.check(event, Project(folder)).decision, expected)

    def test_a_refusal_says_how_to_start_the_work(self):
        folder = self.projects['main']
        reason = guard_main.check(tool_event('Edit', folder, file_path=folder + '/src/app.ts'), Project(folder)).reason
        self.assertIn('git switch -c fix/<name>', reason)

    def test_a_notebook_is_judged_by_its_notebook_path(self):
        folder = self.projects['main']
        event = tool_event('NotebookEdit', folder, notebook_path=folder + '/src/a.ipynb')
        self.assertEqual(guard_main.check(event, Project(folder)).decision, 'deny')

    def test_the_main_branch_is_the_one_flow_conf_names(self):
        folder = os.path.join(self.class_tmp(), 'trunk-project')
        init_repo(folder, 'trunk', 'MAIN_BRANCH=trunk\n')
        event = tool_event('Edit', folder, file_path=folder + '/a.ts')
        self.assertEqual(guard_main.check(event, Project(folder)).decision, 'deny')


if __name__ == '__main__':
    unittest.main()
