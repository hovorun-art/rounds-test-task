"""Records the user's approval of a change's brief (the approval marker in openspec/changes/<name>/).
Only this hook creates the marker (gate_files.py denies it to agents), so approval always comes from the user:
  --prompt : UserPromptSubmit, the user typed /specs-go <name>
  --answer : PostToolUse on AskUserQuestion, the user picked an option whose label starts with
             "Approve the brief" in a question that names the change
and removes it again when the approved brief is edited:
  --edited : PostToolUse on Write|Edit|MultiEdit of openspec/changes/<name>/brief.md whose content no longer
             matches the marker's hash. (An edit through Bash leaves the marker; gate_files.py compares the hash
             anyway.)
A typed /finish [branch] (also "Run /finish", the reply button's text) approves one merge of that branch, else
the checkout's current one, into the main branch: a line "<branch> <unix time> <commit>" is appended to
<git common dir>/spec-flow/.finish-approved, which guard_git.py reads (12 hours, see flowlib/finished.py).
Kabanchik mode: the typed /kabanchik (or /kabanchik on) creates .claude/.kabanchik in the checkout, /kabanchik off
removes it. While it is on, the user's go-ahead stands: --edited approves a written brief.md instead of removing
the approval.
The marker is created only when brief.md has no unchecked item ("- [ ]") left under "To confirm"; otherwise the
agent is told what is still unresolved. The label is matched in English only. When a question names a change whose
brief is ready and offers no such option (a translated label), the agent is told to ask again."""
import datetime
import hashlib
import json
import os
import re

from flowlib import answer, change, git

APPROVE = r'Approve the brief'


def stamp():
    return datetime.datetime.now().astimezone().isoformat(timespec='seconds')


def named_in(text, names):
    """The change name (longest first) that the text names as a whole word."""
    return next((n for n in sorted(names, key=len, reverse=True)
                 if re.search(r'(?<![\w-])' + re.escape(n) + r'(?![\w-])', text)), None)


def approve(root, name, source):
    """Writes the approval marker when the brief is ready; the note for the agent either way."""
    folder = os.path.join(root, 'openspec', 'changes', name)
    if not os.path.isfile(os.path.join(folder, 'brief.md')):
        return f"spec-flow: change '{name}' has no brief.md, so nothing was approved."
    items = change.open_items(folder)
    if items:
        return (f"spec-flow: the brief of '{name}' was NOT approved: {len(items)} item(s) in brief.md are still "
                'unchecked (To confirm):\n' + '\n'.join(items[:20]) + '\nResolve them with the user '
                '(AskUserQuestion), write the answers into the brief and the decision log, then offer approval again.')
    with open(os.path.join(folder, '.decisions-approved'), 'w', encoding='utf-8') as marker:
        marker.write(f'approved: {stamp()}\nsource: {source}\nsha256: {change.brief_hash(folder)}\n')
    return (f"spec-flow: the user approved the brief of '{name}'. Specs and tasks may now be written (continue "
            'with the specs-go workflow).')


def kabanchik_file(root):
    return os.path.join(root, '.claude', '.kabanchik')


def edited(event, root):
    path = (event.get('tool_input') or {}).get('file_path') or ''
    if os.path.basename(path) != 'brief.md' or os.path.basename(os.path.dirname(os.path.dirname(path))) != 'changes':
        return answer.Result()
    folder = os.path.dirname(path if os.path.isabs(path) else os.path.join(event.get('cwd') or root, path))
    name = os.path.basename(folder)
    if os.path.isfile(kabanchik_file(root)):
        return answer.context('PostToolUse', approve(root, name, 'kabanchik: the user ran /kabanchik'))
    marker = os.path.join(folder, '.decisions-approved')
    if not os.path.isfile(marker) or change.brief_hash(folder) is None or change.approved(folder):
        return answer.Result()
    os.remove(marker)
    return answer.context('PostToolUse', f"spec-flow: brief.md of '{name}' changed after the user approved it, so "
                          'the approval was removed. Specs, tasks and the archive are blocked until the user '
                          'approves the brief again: show the brief as it is now and offer "Approve the brief".')


def kabanchik_switch(prompt, root):
    switch = re.fullmatch(r'\s*/kabanchik(?:\s+(on|off))?\s*', prompt)
    if not switch:
        return None
    if switch.group(1) == 'off':
        if os.path.isfile(kabanchik_file(root)):
            os.remove(kabanchik_file(root))
        return 'spec-flow: kabanchik is off. Approvals and questions go to the user again.'
    os.makedirs(os.path.dirname(kabanchik_file(root)), exist_ok=True)
    with open(kabanchik_file(root), 'w', encoding='utf-8') as switch_file:
        switch_file.write(f'on: {stamp()}\n')
    return ('spec-flow: kabanchik is on in this checkout: follow the kabanchik skill. Do what the user says: no '
            'flow skills or OpenSpec, no questions, no subagents, tests at your judgement, one check run at the end.')


def finish_approval(prompt, root):
    typed = re.fullmatch(r'\s*(?:run\s+)?[/／]finish(?:\s+(\S+))?\s*', prompt, re.I)
    if not typed:
        return None
    branch = typed.group(1) or git.git(root, 'branch', '--show-current') or ''
    common = git.common_dir(root)
    commit = git.git(root, 'rev-parse', '-q', '--verify', 'refs/heads/' + branch) if branch else ''
    if not commit or not common:
        return None
    os.makedirs(os.path.join(common, 'spec-flow'), exist_ok=True)
    with open(os.path.join(common, 'spec-flow', '.finish-approved'), 'a', encoding='utf-8') as record:
        record.write(f'{branch} {int(datetime.datetime.now().timestamp())} {commit}\n')
    return (f"spec-flow: the user typed /finish, which approves one merge of '{branch}' into the main branch: the "
            'guard_git hook lets it through without asking for the next 12 hours, as long as the branch gets no '
            'new commits beyond specs and docs (merging the main branch in is fine).')


def prompted(event, root):
    prompt = event.get('prompt', '')
    note = kabanchik_switch(prompt, root) or finish_approval(prompt, root)
    typed = re.match(r'\s*/specs-go\s+([A-Za-z0-9._-]+)', prompt)
    if typed and typed.group(1) in change.active(root):
        note = approve(root, typed.group(1), 'user ran /specs-go')
    return answer.context('UserPromptSubmit', note) if note else answer.Result()


def answers_of(event):
    tool_input, response = event.get('tool_input') or {}, event.get('tool_response')
    found = {}
    for source in (tool_input.get('answers'), response if isinstance(response, dict) else None,
                   response.get('answers') if isinstance(response, dict) else None):
        if isinstance(source, dict):
            found.update({k: v for k, v in source.items() if isinstance(v, str)})
    return found


def ready_unapproved(root, name):
    """brief.md has nothing left to confirm, and no marker holds its current hash."""
    folder = os.path.join(root, 'openspec', 'changes', name)
    return change.brief_hash(folder) is not None and not change.open_items(folder) and not change.approved(folder)


def answered(event, root):
    tool_input, response = event.get('tool_input') or {}, event.get('tool_response')
    questions = [q.get('question', '') for q in tool_input.get('questions', []) if isinstance(q, dict)]
    picked = [q for q, a in answers_of(event).items() if re.match(APPROVE, a.strip(), re.I)]
    if not picked:
        text = response if isinstance(response, str) else json.dumps(response or '', ensure_ascii=False)
        picked = [q for q in questions if re.search(re.escape(f'"{q}"="') + APPROVE, text, re.I)]
    names, notes = change.active(root), []
    for question in picked:
        name = named_in(question, names)
        notes.append(approve(root, name, 'user picked "Approve the brief"') if name else
                     'spec-flow: "Approve the brief" was picked, but the question did not name an active change, so '
                     'nothing was approved. Ask again with the change name in the question.')
    # A question about a change whose brief is ready, with no "Approve the brief" option at all: most likely the
    # approval question with a translated label, which would otherwise fail silently.
    for question in tool_input.get('questions', []):
        if not isinstance(question, dict) or question.get('question', '') in picked:
            continue
        labels = [o.get('label', '') for o in question.get('options') or [] if isinstance(o, dict)]
        if any(re.match(APPROVE, label.strip(), re.I) for label in labels):
            continue
        name = named_in(question.get('question', ''), names)
        if name and ready_unapproved(root, name):
            notes.append(f"spec-flow: the brief of '{name}' is ready but not approved, and this question had no "
                         'option labelled "Approve the brief". If it was the approval question, ask it again with '
                         "that label exactly, in English (the question itself may be in the user's language). "
                         'Nothing was approved.')
    return answer.context('PostToolUse', '\n'.join(notes)) if notes else answer.Result()


def check(event, project, mode):
    root = change.session_root(event, project)
    if mode == '--edited':
        return edited(event, root)
    if mode == '--prompt':
        return prompted(event, root)
    return answered(event, root)
