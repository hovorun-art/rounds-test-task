"""PreToolUse (Write|Edit|MultiEdit|NotebookEdit|Bash): guards the files the flow relies on.
- specs/ and tasks.md are blocked until the user has approved the change's brief (the approval marker in
  openspec/changes/<name>/, which only approve.py creates). The marker holds the sha256 of brief.md at approval,
  so any later edit of brief.md needs a new approval.
- The state files are never written by an agent, only by the hooks: the approval marker (approve.py, which also
  removes it when the brief is edited) and .verdict (verifier.py).
- No agent writes the change-verifier definition (.claude/agents/): the verdict hook trusts its PASS, so only the
  user changes it.
- `openspec archive <name>` runs only when the brief is still the one the user approved, the main branch
  (MAIN_BRANCH in flow.conf) is merged into the change branch, and the verifier gave PASS on the current commit:
  .verdict starts with PASS, its `commit:` is HEAD, and nothing outside openspec/ is uncommitted. In kabanchik
  mode (.claude/.kabanchik, written only by approve.py) no verdict is needed.
- .claude/flow.conf configures these hooks, so a write to it asks the user.
Bash commands are checked by their text: one that names a guarded path and writes (redirect, tee, cp, mv, touch,
rm, sed -i, an interpreter...) is denied, also when a `cd` earlier in the command makes the path relative.
Reading those files stays allowed. Literal commit messages are not part of that text: a message may name a
guarded file and hold a ">" (the Co-Authored-By trailer).
Fails closed: if the check itself breaks, the call is denied instead of passing unchecked."""
import os
import re

from flowlib import answer, change, git
from flowlib.files import read_text
from flowlib.shell import program_and_args, segments, split_redirects

STATE = re.compile(r'(^|[/\s\'"])\.(decisions-approved|verdict|kabanchik|finish-approved)\b')
VERIFIER_AGENT = re.compile(r'\.claude/agents/[^/\s\'"]*change-verifier[^/\s\'"]*\.md\b')
GATED = re.compile(r'((?:[^\s\'"]*/)?)openspec/changes/([^/\s\'"]+)/(specs/|tasks\.md)')
FLOW_CONF = re.compile(r'(^|[/\s\'"])\.claude/flow\.conf\b')
WRITES = re.compile(r'>|\b(tee|cp|mv|touch|rm|ln|truncate|dd|install|perl|python3?|node|ruby)\b'
                    r'|\bsed\s+(-[a-zA-Z]*i|--in-place)')
GATED_WORD = re.compile(r'[^\s\'"<>|;&()]*(?:specs/[^\s\'"<>|;&()]*|tasks\.md)')
READ_ONLY_GIT = ('add', 'status', 'diff', 'log', 'show')

STATE_HINTS = {
    'verdict': "the verifier hook records it from the change-verifier's report: run the change-verifier (step 2 of "
               'the finish skill)',
    'decisions-approved': 'only the user approves a brief: offer "Approve the brief" or ask them to run '
                          '/specs-go <change>',
    'kabanchik': 'only the user switches kabanchik mode, by typing /kabanchik or /kabanchik off',
    'finish-approved': "only the user's typed /finish records it",
}
AGENT_REASON = ("Blocked: the hooks record the change-verifier agent's verdict as the proof for the archive, so "
                'agents never write its definition; only the user changes it.')
CONF_REASON = ("Project rule: .claude/flow.conf configures the spec-flow hooks (the main branch, test first, "
               "English only), so changing it needs the user's approval.")


def only_read_only_git(command):
    """Every part of the command is a git add/status/diff/log/show that writes no file by redirect, so it may
    name a state file (a path argument, a `-- <file>` filter) without writing it."""
    found = segments(command)
    for seg in found or []:
        words, targets = split_redirects(seg)
        prog, rest = program_and_args(words)
        if targets or prog != 'git' or rest[:1] not in [[sub] for sub in READ_ONLY_GIT]:
            return False
    return bool(found)


def state_refusal(text):
    name = STATE.search(text).group(2)
    return answer.deny(f'Blocked: .{name} is a state file owned by the spec-flow hooks; agents never write, move or '
                       f'delete it. Instead: {STATE_HINTS[name]}. If this call does more than that, run the rest as '
                       'a call without this file.')


def gate_reason(name):
    return (f"Blocked: the brief of change '{name}' is not approved, or brief.md changed after the user approved "
            'it, so its specs and tasks may not be written. Instead: 1. Write or update '
            f'openspec/changes/{name}/brief.md (Product and Technical hold only what the user said or confirmed; '
            'everything else is an item under "To confirm"). 2. Resolve those items with AskUserQuestion (see '
            '"Asking" in CLAUDE.md), write the answers into the brief and the reason into decisions.md. 3. Have '
            f'the user approve: they run /specs-go {name}, or pick "Approve the brief" when you offer it. Never '
            'create the approval marker yourself.')


def without_messages(command):
    """The command without the literal text of commit messages, which runs nothing and writes nothing."""
    command = re.sub(r'"?\$\(\s*cat\s+<<-?\s*([\'"])(\w+)\1[ \t]*\n.*?\n[ \t]*\2[ \t]*\n?\s*\)"?', ' MESSAGE ',
                     command, flags=re.S)
    command = re.sub(r"(?<=\s)(-[a-zA-Z]*m|--message)(=|\s+)'[^']*'", r'\1 MESSAGE', command)
    return re.sub(r'(?<=\s)(-[a-zA-Z]*m|--message)(=|\s+)"(?:[^"\\$`]|\\[^$`])*"', r'\1 MESSAGE', command)


class Gate:
    def __init__(self, cwd, project):
        self.cwd, self.project = cwd, project

    def git_root(self):
        return git.top(self.cwd) or ''

    def project_root(self, prefix, name):
        """Where `<prefix>openspec/changes/<name>` is. A relative path the cwd does not hold (the cwd is a
        subfolder and the command changed into the root first) is looked up from the checkout's root."""
        if os.path.isabs(prefix):
            return os.path.normpath(prefix)
        for base in (self.cwd, self.git_root()):
            root = os.path.normpath(os.path.join(base, prefix))
            if base and os.path.isdir(os.path.join(root, 'openspec', 'changes', name)):
                return root
        return os.path.normpath(os.path.join(self.cwd, prefix))

    def approved(self, prefix, name):
        return change.approved(os.path.join(self.project_root(prefix, name), 'openspec', 'changes', name))

    def after_cd(self, command):
        """The guarded paths this command names relative to a directory it changed into, made absolute."""
        base, found = self.cwd, []
        for m in re.finditer(r'(?:^|[;&|\n(])\s*cd\s+("[^"]*"|\'[^\']*\'|[^\s;&|)]+)', command):
            base = os.path.normpath(os.path.join(base, os.path.expanduser(m.group(1).strip('\'"'))))
            found.append(base + '/')  # inside specs/ every write counts
            for word in GATED_WORD.findall(command):
                if not os.path.isabs(word):
                    found.append(os.path.normpath(os.path.join(base, word)) + ('/' if word.endswith('/') else ''))
        return found

    def archived_change(self, command):
        """(name, root) of the change the command archives (`openspec archive <name>`, or the finish skill's
        `mv openspec/changes/<name> openspec/changes/archive/...`), or (None, None)."""
        name = root = None
        m = re.search(r'(?:^|[;&|\n(]|\s)openspec\s+archive\b([^;&|\n]*)', command)
        if m:
            words = [w.strip('\'"') for w in m.group(1).split() if not w.startswith('-')]
            if words:
                name = words[0]
                root = next((r for r in (self.project_root('', name), self.project.dir)
                             if r and os.path.isdir(os.path.join(r, 'openspec', 'changes', name))), None)
        for m in re.finditer(r'(?:^|[;&|\n(]|\s)mv\b([^;&|\n]*)', command):
            words = [w.strip('\'"') for w in m.group(1).split() if not w.startswith('-')]
            if len(words) < 2 or not re.search(r'(^|/)openspec/changes/archive(/|$)', words[-1]):
                continue
            for w in words[:-1]:
                src = re.match(r'^((?:.*/)?)openspec/changes/([^/]+)/?$', w)
                if src and src.group(2) != 'archive':
                    name = src.group(2)
                    root = self.project_root(src.group(1), name)
                    if not os.path.isdir(os.path.join(root, 'openspec', 'changes', name)):
                        root = None
        return name, root

    def archive_block(self, command):
        """Why archiving a change in this command may not run yet, or None."""
        name, root = self.archived_change(command)
        if not name or not root:
            return None  # nothing is archived here, or no such change: the command reports it
        how = (f" Run the final checks of the finish skill (its step 2): the change-verifier on '{name}' until it "
               'returns PASS on the current commit, then archive.')
        if not change.approved(os.path.join(root, 'openspec', 'changes', name)):
            return (f"Blocked: brief.md of '{name}' is not the brief the user approved (it changed after the "
                    'approval, or was never approved), so the change may not be archived. Show the user the brief '
                    'as it is now and offer "Approve the brief" again; then the verifier checks the code against it.')
        main = self.project.main
        if git.branch_exists(root, main) and not git.is_ancestor(root, main, 'HEAD'):
            return (f"Blocked: the main branch ({main}) has commits that are not in this branch, so '{name}' was "
                    f'verified on an outdated base. Merge it in first (`git merge {main}`), then run the final '
                    'checks of the finish skill again.')
        if os.path.isfile(os.path.join(root, '.claude', '.kabanchik')):
            return None  # the user's kabanchik mode: no verifier
        try:
            lines = read_text(os.path.join(root, 'openspec', 'changes', name, '.verdict')).splitlines()
        except OSError:
            return f"Blocked: change '{name}' has no verifier verdict yet, so it may not be archived." + how
        if not lines or lines[0].strip() != 'PASS':
            return (f"Blocked: the last verifier verdict for '{name}' is "
                    f"{lines[0].strip() if lines else 'empty'}, not PASS." + how)
        head = git.git(root, 'rev-parse', 'HEAD') or ''
        commit = next((l.split(':', 1)[1].strip() for l in lines[1:] if l.startswith('commit:')), '')
        if head and commit and head != commit:
            return (f"Blocked: the verifier's PASS for '{name}' was given on commit {commit[:10]}, but HEAD is "
                    f'{head[:10]}: the code changed after it.' + how)
        dirty = [l[3:] for l in (git.output(root, 'status', '--porcelain') or '').splitlines()
                 if not l[3:].strip('"').startswith('openspec/')]
        if head and dirty:
            return (f"Blocked: uncommitted changes outside openspec/ ({', '.join(dirty[:5])}) were not part of the "
                    'verified commit.' + how)
        return None

    def bash(self, command):
        reason = self.archive_block(command)
        if reason:
            return answer.deny(reason)
        # Redirects that write nothing (2>/dev/null, 2>&1) are not writes.
        if not WRITES.search(re.sub(r'\d*>>?\s*/dev/null\b|\d*>&\d*-?', ' ', command)):
            return answer.Result()
        if STATE.search(command) and not only_read_only_git(command):
            return state_refusal(command)
        if VERIFIER_AGENT.search(command):
            return answer.deny(AGENT_REASON)
        if FLOW_CONF.search(command):
            return answer.ask(CONF_REASON)
        for prefix, name, _ in GATED.findall(command) + [g for p in self.after_cd(command) for g in GATED.findall(p)]:
            if name != 'archive' and not self.approved(prefix, name):
                return answer.deny(gate_reason(name))
        return answer.Result()

    def path(self, path):
        if not path:
            return answer.Result()
        if STATE.search('/' + os.path.basename(path)):
            return state_refusal('/' + os.path.basename(path))
        if VERIFIER_AGENT.search(path):
            return answer.deny(AGENT_REASON)
        if FLOW_CONF.search(path):
            return answer.ask(CONF_REASON)
        m = GATED.search(path)
        if m and m.group(2) != 'archive' and not self.approved(m.group(1), m.group(2)):
            return answer.deny(gate_reason(m.group(2)))
        return answer.Result()


def check(event, project):
    tool_input = event.get('tool_input') or {}
    gate = Gate(event.get('cwd') or project.dir or os.getcwd(), project)
    if event.get('tool_name', '') == 'Bash':
        return gate.bash(without_messages(tool_input.get('command', '')))
    return gate.path(tool_input.get('file_path') or tool_input.get('notebook_path') or '')
