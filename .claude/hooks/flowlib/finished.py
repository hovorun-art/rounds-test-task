"""When the main branch takes a branch in without asking the user: only after the user typed /finish."""
import os
import re
import time

from flowlib import git
from flowlib.files import read_text

DOCS_ONLY = re.compile(r'(.*\.md|docs/.*|openspec/.*|\.claude/(skills|rules|agents)/.*)')


def finish_typed(directory, name, main):
    """The user typed /finish for this branch in the last 12 hours (approve records it with the branch's commit;
    agents cannot). It approves one merge: the recorded commit is not on the main branch yet, and the branch's
    own commits after it (not the ones merged in from the main branch) change only specs and docs."""
    try:
        lines = read_text(os.path.join(git.common_dir(directory) or '', 'spec-flow', '.finish-approved')).split('\n')
    except OSError:
        return False
    for line in lines:
        parts = line.split()
        if len(parts) != 3 or parts[0] != name or not parts[1].isdigit() or time.time() - int(parts[1]) >= 12 * 3600:
            continue
        commit = parts[2]
        if git.is_ancestor(directory, commit, main) or not git.is_ancestor(directory, commit, name):
            continue  # already merged once, or the branch was rewritten
        after = (git.git(directory, 'log', '--no-merges', '--format=', '--name-only', commit + '..' + name,
                         '--not', main) or '').split()
        if all(DOCS_ONLY.fullmatch(f) for f in after):
            return True
    return False
