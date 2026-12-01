"""PreToolUse (Write|Edit|MultiEdit|Bash): the base distribution of an image (alpine, debian, ubuntu, distroless...)
is the user's call. Switching it once broke the dev stack: other libc, other packages, other users. So an edit of
a Dockerfile or a Compose file that changes the distribution of an image asks the user; a version bump inside the
same distribution (alpine3.23 -> alpine3.24) passes.
- Write/Edit/MultiEdit: the file before and after the edit is compared, image by image (FROM and image: lines;
  the image is the reference without its tag and digest).
- Bash: a command that writes into a Dockerfile or a Compose file (sed -i, perl -i, a redirect, tee, cp, mv)
  cannot be compared, so it asks.
Fails closed: if the check breaks, the call is put to the user."""
import os
import re

from flowlib import answer
from flowlib.files import read_text
from flowlib.shell import program_and_args, segments, split_args, split_redirects, without_heredoc_messages

IMAGE_FILE = re.compile(r'(^|/)([^/\s]*Dockerfile[^/\s]*|(docker-)?compose[^/\s]*\.ya?ml)$', re.I)
IMAGE_LINE = re.compile(r'^\s*(?:FROM\s+(?:--platform=\S+\s+)?|image:\s*)("[^"]+"|\'[^\']+\'|\S+)', re.I | re.M)
BASH_TARGET = r'[^\s;&|]*(Dockerfile|compose[^\s;&|]*\.ya?ml)'
DISTRO = {
    'alpine': 'alpine',
    'debian': 'debian', 'bookworm': 'debian', 'bullseye': 'debian', 'buster': 'debian', 'trixie': 'debian',
    'slim': 'debian',
    'ubuntu': 'ubuntu', 'focal': 'ubuntu', 'jammy': 'ubuntu', 'noble': 'ubuntu',
    'distroless': 'distroless', 'wolfi': 'wolfi', 'chainguard': 'wolfi',
    'ubi': 'redhat', 'rhel': 'redhat', 'centos': 'redhat', 'fedora': 'redhat', 'rocky': 'redhat',
    'alma': 'redhat', 'busybox': 'busybox', 'scratch': 'scratch',
}


def ask(reason):
    return answer.ask('Project rule: ' + reason + " The base distribution of an image is the user's call (alpine vs "
                      'debian once broke the dev stack). To go on without asking: keep the distribution (a version '
                      'bump inside it passes), or leave the image lines as they are.')


def images(text):
    """{image name: the distributions its FROM and image: lines use} ('default': the tag names none)."""
    out = {}
    for ref in IMAGE_LINE.findall(text):
        ref = ref.strip('"\'').split('@')[0]
        name, _, tag = ref.rpartition(':') if ':' in ref.rsplit('/', 1)[-1] else (ref, '', '')
        if '/' not in name and ':' not in ref:
            continue  # a build stage (FROM install AS migrate) or an image without a tag: nothing to compare
        words = re.split(r'[^a-z]+', (name.rsplit('/', 1)[-1] + ' ' + tag).lower())
        found = sorted({DISTRO[w] for w in words if w in DISTRO})
        out.setdefault(name, set()).add('/'.join(found) or 'default')
    return out


def distribution_change(before, after):
    old, new = images(before), images(after)
    seen = set().union(*old.values()) if old else set()
    for name, distros in new.items():
        if name in old and old[name] != distros:
            return f'{name}: {", ".join(sorted(old[name]))} -> {", ".join(sorted(distros))}.'
        if name not in old and distros - seen:
            return f'{name} brings {"/".join(sorted(distros - seen))}, which the file did not use.'
    return None


def edited_text(tool, tool_input, before):
    if tool == 'Write':
        return tool_input.get('content', '')
    after = before
    for edit in tool_input.get('edits') or [tool_input]:
        old, new = edit.get('old_string', ''), edit.get('new_string', '')
        after = after.replace(old, new) if edit.get('replace_all') else after.replace(old, new, 1)
    return after


def writes_image_file_by_text(command):
    """For a command that cannot be parsed: any redirect, tee, cp or mv into a Dockerfile or a Compose file."""
    return bool(re.search(r'\b(sed|perl)\s+(-\w+\s+)*-\w*i.*' + BASH_TARGET, command)
                or re.search(r'(>|\btee\s+(-a\s+)?)\s*' + BASH_TARGET, command)
                or re.search(r'\b(cp|mv)\b[^;&|]*\s' + BASH_TARGET + r'\s*($|[;&|])', command))


def written_files(prog, rest):
    """The files a program writes by its arguments: tee, cp and mv onto, sed and perl in place."""
    plain, flags = split_args(rest)
    if prog == 'tee':
        return plain
    if prog in ('cp', 'mv'):
        return plain[-1:]
    if prog in ('sed', 'perl') and any(re.match(r'^-[a-zA-Z]*i', f) or f.startswith('--in-place') for f in flags):
        return plain
    return []


def writes_image_file(command):
    """The command writes into a Dockerfile or a Compose file: a redirect, tee, cp, mv or an in-place edit."""
    found = segments(without_heredoc_messages(command))
    if found is None:
        return writes_image_file_by_text(command)
    for seg in found:
        words, targets = split_redirects(seg)
        prog, rest = program_and_args(words)
        if any(IMAGE_FILE.search(path) for path in targets + written_files(prog, rest)):
            return True
    return False


def check(event, project):
    tool, tool_input = event.get('tool_name', ''), event.get('tool_input') or {}
    if tool in ('Write', 'Edit', 'MultiEdit'):
        path = tool_input.get('file_path', '')
        if not IMAGE_FILE.search(path):
            return answer.Result()
        try:
            before = read_text(path)
        except OSError:
            before = ''
        found = distribution_change(before, edited_text(tool, tool_input, before))
        if found:
            return ask(f'this edit changes the distribution of an image in {os.path.basename(path)}: {found}')
    elif tool == 'Bash' and writes_image_file(tool_input.get('command', '')):
        return ask('this command writes into a Dockerfile or a Compose file, where the hook cannot compare the '
                   'image distributions; edit the file with the Edit tool instead, or let the user approve it.')
    return answer.Result()
