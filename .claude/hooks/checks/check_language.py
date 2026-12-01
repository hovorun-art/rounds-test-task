"""English-only check. Flags Cyrillic, CJK, Arabic, Hebrew, Hangul, Thai and Devanagari in any text file of the
project outside TRANSLATIONS_DIR, IGNORED_DIRS, .git and lockfiles (see .claude/flow.conf). Files outside the
project (scratchpad, memory) are not checked.
  run.py check_language          scan every tracked/untracked non-ignored file in the project
  run.py check_language <file>.. scan those files only
  run.py check_language --post   PostToolUse: scan the file the hook JSON on stdin says was edited
Exit 2 with the offending lines on stderr (PostToolUse feeds this back to Claude). Exceptions: paths matching
LANGUAGE_IGNORE (a regex in flow.conf) and single lines that carry the marker "allow-non-english"."""
import os
import re

from flowlib import answer, git
from flowlib.files import read_text

# Cyrillic, Hebrew and Arabic, Devanagari, Thai, Japanese kana, CJK, Hangul (code point ranges)
SCRIPTS = [(0x0400, 0x052F), (0x0590, 0x06FF), (0x0900, 0x097F), (0x0E00, 0x0E7F), (0x3040, 0x30FF),
           (0x3400, 0x4DBF), (0x4E00, 0x9FFF), (0xAC00, 0xD7AF)]
BAD = re.compile('[' + ''.join(f'{chr(first)}-{chr(last)}' for first, last in SCRIPTS) + ']')
LOCKFILES = r'(^|/)[^/]*-lock\.(json|yaml)$|(^|/)[^/]*\.lock$'


def reads_event(args):
    return args[:1] == ['--post']


def skipped_paths(conf):
    folders = [conf['TRANSLATIONS_DIR'], r'\.git'] + conf['IGNORED_DIRS'].split()
    return re.compile(r'(^|/)(' + '|'.join(folders) + r')/|' + LOCKFILES)


def offending_lines(files, project):
    skip = skipped_paths(project.conf)
    user_skip = re.compile(project.conf['LANGUAGE_IGNORE']) if project.conf['LANGUAGE_IGNORE'] else None
    root = os.path.realpath(project.dir) + os.sep
    hits = []
    for name in files:
        real = os.path.realpath(os.path.join(project.dir, name))
        if not real.startswith(root):
            continue  # scratchpad, memory and other files outside the project are not the project's text
        rel = real.removeprefix(root)
        if skip.search(rel) or (user_skip and user_skip.search(rel)):
            continue
        try:
            text = read_text(real)
        except (OSError, UnicodeDecodeError):
            continue
        hits += [f'{rel}:{n}: {line.strip()[:100]}' for n, line in enumerate(text.splitlines(), 1)
                 if BAD.search(line) and 'allow-non-english' not in line]
    return hits


def check(event, project, *args):
    if project.conf['ENGLISH_ONLY'] != '1':
        return answer.Result()
    files = list(args)
    if reads_event(args):
        path = (event.get('tool_input') or {}).get('file_path', '')
        if not path:
            return answer.Result()
        files = [path]
    elif not files:
        files = (git.output(project.dir, 'ls-files', '-co', '--exclude-standard') or '').splitlines()
    hits = offending_lines(files, project)
    if not hits:
        return answer.Result()
    return answer.refuse(
        'Non-English text found outside translation files (project rule: English only; other languages only in '
        f'{project.conf["TRANSLATIONS_DIR"]}/). Translate or move these; for a deliberate exception add '
        '"allow-non-english" in a comment on that line or match the path with LANGUAGE_IGNORE in .claude/flow.conf:\n'
        + '\n'.join(hits[:30]))
