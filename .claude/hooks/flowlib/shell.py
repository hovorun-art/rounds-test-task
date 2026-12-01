"""Reading a Bash command the way the guards need it: segments, quotes, directories."""
import os
import re
import shlex

SEPARATORS = {'&&', '||', ';', '|', '&', '(', ')', ';;', '|&'}
# A message passed as "$(cat <<'EOF' ... EOF)" is literal text.
HEREDOC = re.compile(r"\"?\$\(\s*cat\s+<<-?\s*(['\"])(\w+)\1[ \t]*\n.*?\n[ \t]*\2[ \t]*\n?\s*\)\"?", re.S)


def split_lines(text):
    """Newlines outside quotes separate commands, like `;`."""
    out, quote, i = [], None, 0
    while i < len(text):
        c = text[i]
        if c == '\\' and quote != "'" and i + 1 < len(text):
            out.append(text[i:i + 2])
            i += 2
            continue
        if quote:
            if c == quote:
                quote = None
        elif c in '\'"':
            quote = c
        elif c == '\n':
            c = ' ; '
        out.append(c)
        i += 1
    return ''.join(out)


def without_heredoc_messages(command):
    return HEREDOC.sub(' MESSAGE ', command)


def segments(command):
    """The command split at `&&`, `;`, `|`... into token lists, or None when it cannot be parsed."""
    try:
        lexer = shlex.shlex(split_lines(command), posix=True, punctuation_chars=True)
        lexer.whitespace_split = True
        tokens = list(lexer)
    except ValueError:
        return None
    found, current = [], []
    for token in tokens:
        if token in SEPARATORS:
            if current:
                found.append(current)
            current = []
        else:
            current.append(token)
    if current:
        found.append(current)
    return found


REDIRECTS = {'>', '>>', '>|', '&>', '&>>'}
READ_REDIRECTS = {'>&', '<', '<<', '<<<', '<&'}
WRAPPERS = ('command', 'env', 'time', 'sudo')


def split_redirects(seg):
    """(the words without redirects, the files the segment writes by redirect)."""
    words, targets, i = [], [], 0
    while i < len(seg):
        token = seg[i]
        if token in REDIRECTS | READ_REDIRECTS and words and words[-1].isdigit():
            words.pop()  # the fd number of 2>file
        if token in REDIRECTS and i + 1 < len(seg):
            targets.append(seg[i + 1])
            i += 2
        elif token in READ_REDIRECTS and i + 1 < len(seg):
            i += 2
        else:
            words.append(token)
            i += 1
    return words, targets


def program_and_args(words):
    """(the program's name, its arguments) after leading `VAR=x` assignments and wrappers, or (None, [])."""
    while words and (is_assignment(words[0]) or words[0] in WRAPPERS):
        words = words[1:]
    return (os.path.basename(words[0]), words[1:]) if words else (None, [])


def resolve(base, path):
    path = os.path.expanduser(path)
    return os.path.normpath(path if os.path.isabs(path) else os.path.join(base, path))


def is_assignment(word):
    return re.match(r'^[A-Za-z_][A-Za-z0-9_]*=', word) is not None


def split_args(args):
    """(plain words, flags) of an argument list."""
    return [a for a in args if not a.startswith('-')], [a for a in args if a.startswith('-')]
