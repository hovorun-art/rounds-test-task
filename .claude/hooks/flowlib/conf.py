"""The project's .claude/flow.conf (KEY=value lines, also sourced by the shell scripts)."""
import os
import shlex

from flowlib.files import read_text

DEFAULTS = {
    'MAIN_BRANCH': 'main', 'TDD_STRICT': '0', 'SRC_PATTERN': '', 'TEST_PATTERN': '',
    'ENGLISH_ONLY': '1', 'TRANSLATIONS_DIR': 'locales', 'LANGUAGE_IGNORE': '', 'IGNORED_DIRS': '',
}


class Project:
    """The project dir a hook runs for and its settings."""

    def __init__(self, directory):
        self.dir = directory
        self.conf = dict(DEFAULTS)
        try:
            lines = read_text(os.path.join(directory, '.claude', 'flow.conf')).splitlines()
        except OSError:
            return
        for line in lines:
            key, equals, value = line.partition('=')
            if not equals or not key.isidentifier():
                continue
            try:
                words = shlex.split(value, comments=True)
            except ValueError:
                continue
            self.conf[key] = words[0] if words else ''

    @classmethod
    def from_env(cls):
        return cls(os.environ.get('CLAUDE_PROJECT_DIR') or os.getcwd())

    @property
    def main(self):
        return self.conf['MAIN_BRANCH'] or 'main'
