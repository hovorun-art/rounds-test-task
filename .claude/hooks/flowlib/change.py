"""Files of an OpenSpec change: the approved brief and the folders of the active changes."""
import hashlib
import os
import re

from flowlib import git
from flowlib.files import read_bytes, read_text


def brief_hash(folder):
    try:
        return hashlib.sha256(read_bytes(os.path.join(folder, 'brief.md'))).hexdigest()
    except OSError:
        return None


def marker_hash(folder):
    try:
        marker = read_text(os.path.join(folder, '.decisions-approved'))
    except OSError:
        return None
    found = re.search(r'^sha256: ([0-9a-f]{64})$', marker, re.M)
    return found.group(1) if found else None


def approved(folder):
    """The marker holds the sha256 of brief.md as it is now."""
    current = brief_hash(folder)
    return current is not None and current == marker_hash(folder)


def open_items(folder):
    try:
        return [l.strip() for l in read_text(os.path.join(folder, 'brief.md')).splitlines() if re.match(r'\s*- \[ \]', l)]
    except OSError:
        return []


def active(root):
    folder = os.path.join(root, 'openspec', 'changes')
    if not os.path.isdir(folder):
        return []
    return [n for n in os.listdir(folder) if n != 'archive' and os.path.isdir(os.path.join(folder, n))]


def session_root(event, project):
    """The checkout the session works in: a worktree's own root, not the project dir it was opened from."""
    cwd = event.get('cwd') or ''
    if cwd:
        top = git.top(cwd)
        if top:
            return top
    return project.dir or cwd or os.getcwd()
