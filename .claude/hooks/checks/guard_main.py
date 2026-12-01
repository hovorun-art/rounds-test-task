"""PreToolUse (Write|Edit|MultiEdit|NotebookEdit|Bash): no file of the project is changed while its checkout is
on the main branch (MAIN_BRANCH in flow.conf). Every change, fix or instruction update starts on its own branch
(or worktree); the main branch only receives merges.
- Write/Edit/MultiEdit/NotebookEdit: denied when the file's git checkout is on the main branch, unless the file
  is git-ignored (local settings, build output). Files outside any git repo are not checked.
- Bash: denied on the main branch when the command visibly writes into the checkout: a redirect or tee into it,
  sed -i / perl -i, cp/mv/rm/touch/mkdir/ln/truncate on its paths, `openspec new|archive|init`,
  `git mv|rm|apply|am|stash pop|stash apply`, npm/pnpm/yarn add or remove of a package, and --fix/--write runs
  (eslint, prettier). Scripts that write files on their own cannot be seen; CLAUDE.md covers them.
Fails closed: if the check itself breaks, the call is denied instead of passing unchecked."""
import os
import re

from flowlib import answer, git
from flowlib.shell import program_and_args, resolve, segments, split_args, split_redirects

PACKAGE_MANAGERS = ('npm', 'pnpm', 'yarn', 'bun')
PACKAGE_CHANGES = ('add', 'remove', 'rm', 'uninstall', 'un', 'i', 'install', 'update', 'up', 'upgrade')


def existing_dir(path):
    found = path if os.path.isdir(path) else os.path.dirname(path)
    while found and not os.path.isdir(found):
        parent = os.path.dirname(found)
        if parent == found:
            return None
        found = parent
    return found or None


def on_main(path, main):
    """The checkout holding `path` is on the main branch and `path` is tracked or trackable there."""
    directory = existing_dir(path)
    if not directory:
        return False
    top = git.top(directory)
    if not top:
        return False
    real, inside = os.path.realpath(path), os.path.join(os.path.realpath(top), '.git')
    if real == inside or real.startswith(inside + os.sep):
        return False
    if git.branch(top) != main:
        return False
    return not git.succeeds(top, 'check-ignore', '-q', '--', real)


def refusal(what, main):
    return answer.deny(
        f'Blocked: {what} is on the main branch ({main}). Nothing is changed on the main branch, not even docs or '
        'instructions; it only receives merges. Start the work on its own branch first, as a call of its own: '
        '`git switch -c fix/<name>` for a fix or an instruction update (a change with new behaviour gets its own '
        'worktree and branch: the start skill). Then repeat this call.')


def writes(base, path, main):
    if not path or path.startswith('$') or path.startswith('/dev/'):
        return None
    return path + ' (written by this command)' if on_main(resolve(base, path), main) else None


def git_change(rest, cwd):
    """(the first words of the git subcommand, the directory git runs in)."""
    j, directory = 0, cwd
    while j < len(rest) and rest[j].startswith('-'):
        if rest[j] == '-C' and j + 1 < len(rest):
            directory = resolve(directory, rest[j + 1])
            j += 2
        else:
            j += 2 if rest[j] in ('-c', '--git-dir', '--work-tree') else 1
    return rest[j:j + 2], directory


def program_writes(prog, rest, cwd, main):
    """What the program writes into a checkout that is on the main branch, or None."""
    plain, flags = split_args(rest)
    here = os.path.join(cwd, '.')
    in_place = any(re.match(r'^-[a-zA-Z]*i', f) or f.startswith('--in-place') for f in flags)
    targets = []
    if prog == 'tee' or prog in ('mv', 'rm', 'touch', 'mkdir', 'rmdir', 'truncate', 'unlink'):
        targets = plain
    elif prog in ('cp', 'ln', 'install'):
        targets = plain[-1:]
    elif prog in ('sed', 'perl') and in_place:
        targets = plain[1:] if prog == 'sed' else plain
    for target in targets:
        what = writes(cwd, target, main)
        if what:
            return what
    if prog == 'openspec' and plain[:1] in (['new'], ['archive'], ['init']) and on_main(here, main):
        return f'`openspec {plain[0]}` writes into a checkout that'
    if prog == 'git':
        sub, directory = git_change(rest, cwd)
        if (sub[:1] in (['mv'], ['rm'], ['apply'], ['am']) or sub in (['stash', 'pop'], ['stash', 'apply'])) \
                and on_main(os.path.join(directory, '.'), main):
            return f'`git {" ".join(sub)}` changes files in a checkout that'
    if prog in PACKAGE_MANAGERS and plain[:1] and plain[0] in PACKAGE_CHANGES \
            and (plain[0] not in ('i', 'install') or len(plain) > 1) and on_main(here, main):
        return f'`{prog} {plain[0]}` changes package files in a checkout that'
    if ('--fix' in flags or '--write' in flags) and on_main(here, main):
        return 'a --fix/--write run changes files in a checkout that'
    return None


def command_writes(command, cwd, main):
    """What a Bash command visibly writes into a checkout that is on the main branch, or None."""
    found = segments(command)
    if found is None:  # heredoc bodies, unbalanced quotes: judge by text against the cwd's checkout
        text = r'(^|[^0-9&>])>>?\s*[^&\s/]|\bsed\s+-[a-zA-Z]*i|\btee\b|\bopenspec\s+(new|archive|init)\b'
        if re.search(text, command) and on_main(os.path.join(cwd, '.'), main):
            return 'this command writes into a checkout that'
        return None
    for seg in found:
        words, targets = split_redirects(seg)
        for target in targets:
            what = writes(cwd, target, main)
            if what:
                return what
        prog, rest = program_and_args(words)
        if prog is None:
            continue
        if prog == 'cd':
            plain, _ = split_args(rest)
            cwd = resolve(cwd, plain[0] if plain else '~')
            continue
        what = program_writes(prog, rest, cwd, main)
        if what:
            return what
    return None


def check(event, project):
    main, tool_input = project.main, event.get('tool_input') or {}
    cwd = event.get('cwd') or project.dir or os.getcwd()
    if event.get('tool_name', '') == 'Bash':
        what = command_writes(tool_input.get('command', ''), cwd, main)
        return refusal(what, main) if what else answer.Result()
    path = tool_input.get('file_path') or tool_input.get('notebook_path') or ''
    if not path:
        return answer.Result()
    if not os.path.isabs(path):
        path = os.path.join(cwd, path)
    if on_main(path, main):
        return refusal(os.path.relpath(path, cwd) if path.startswith(cwd) else path, main)
    return answer.Result()
