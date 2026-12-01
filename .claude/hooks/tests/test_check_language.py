"""check_language: project text is English; other languages live only in the translation folder."""
import unittest

from checks import check_language
from tests.support import Project, TempDirs, init_repo, write

UKRAINIAN = ''.join(chr(code) for code in (0x41F, 0x440, 0x438, 0x432, 0x456, 0x442))  # a Cyrillic word


class CheckLanguageTest(TempDirs):
    def project(self, conf='MAIN_BRANCH=main\n'):
        folder = self.tmp()
        init_repo(folder, 'main', conf)
        return folder

    def scan(self, folder, *args, event=None):
        return check_language.check(event or {}, Project(folder), *args)

    def test_a_file_with_another_language_is_refused(self):
        folder = self.project()
        write(f'{folder}/src/a.ts', f'// {UKRAINIAN}\n')
        result = self.scan(folder, 'src/a.ts')
        self.assertEqual((result.code, 'src/a.ts:1' in result.err), (2, True))

    def test_english_text_passes(self):
        folder = self.project()
        write(f'{folder}/src/a.ts', '// hello\n')
        self.assertEqual(self.scan(folder, 'src/a.ts').code, 0)

    def test_the_translation_folder_is_an_exception(self):
        folder = self.project()
        write(f'{folder}/locales/uk.json', f'{{"hi": "{UKRAINIAN}"}}\n')
        self.assertEqual(self.scan(folder, 'locales/uk.json').code, 0)

    def test_a_line_marked_allow_non_english_is_an_exception(self):
        folder = self.project()
        write(f'{folder}/src/a.ts', f'// {UKRAINIAN} allow-non-english\n')
        self.assertEqual(self.scan(folder, 'src/a.ts').code, 0)

    def test_every_supported_script_is_flagged(self):
        scripts = {'Hebrew': 0x05D0, 'Arabic': 0x0627, 'Devanagari': 0x0905, 'Thai': 0x0E01, 'kana': 0x3042,
                   'CJK': 0x4E2D, 'Hangul': 0xAC00}
        for name, code in scripts.items():
            with self.subTest(name):
                folder = self.project()
                write(f'{folder}/a.md', chr(code) + '\n')
                self.assertEqual(self.scan(folder, 'a.md').code, 2)

    def test_the_report_names_the_line_and_lists_at_most_30_hits(self):
        folder = self.project()
        write(f'{folder}/a.md', 'English\nEnglish\n' + f'{UKRAINIAN}\n' * 40)
        result = self.scan(folder, 'a.md')
        hits = [line for line in result.err.splitlines() if line.startswith('a.md:')]
        self.assertEqual((hits[0].startswith('a.md:3:'), len(hits)), (True, 30))

    def test_ignored_folders_and_lockfiles_are_skipped(self):
        folder = self.project('MAIN_BRANCH=main\nIGNORED_DIRS="dist build"\n')
        for path in ('dist/a.js', 'build/b.js', 'package-lock.json', 'poetry.lock'):
            write(f'{folder}/{path}', f'{UKRAINIAN}\n')
        self.assertEqual(self.scan(folder, 'dist/a.js', 'build/b.js', 'package-lock.json', 'poetry.lock').code, 0)

    def test_a_file_that_is_not_text_is_skipped(self):
        folder = self.project()
        with open(f'{folder}/blob.bin', 'wb') as blob:
            blob.write(b'\xff\xfe\x00')
        self.assertEqual(self.scan(folder, 'blob.bin').code, 0)

    def test_a_path_matching_language_ignore_is_skipped(self):
        folder = self.project("MAIN_BRANCH=main\nLANGUAGE_IGNORE='(^|/)fixtures/'\n")
        write(f'{folder}/fixtures/a.txt', f'{UKRAINIAN}\n')
        self.assertEqual(self.scan(folder, 'fixtures/a.txt').code, 0)

    def test_without_arguments_every_project_file_is_scanned(self):
        folder = self.project()
        write(f'{folder}/notes.md', f'{UKRAINIAN}\n')
        self.assertEqual(self.scan(folder).code, 2)

    def test_after_an_edit_only_the_edited_file_is_scanned(self):
        folder = self.project()
        write(f'{folder}/a.md', f'{UKRAINIAN}\n')
        write(f'{folder}/b.md', 'English\n')
        event = {'tool_input': {'file_path': f'{folder}/b.md'}}
        self.assertEqual(self.scan(folder, '--post', event=event).code, 0)

    def test_a_file_outside_the_project_is_not_checked(self):
        folder = self.project()
        outside = self.tmp()
        write(f'{outside}/a.md', f'{UKRAINIAN}\n')
        self.assertEqual(self.scan(folder, f'{outside}/a.md').code, 0)

    def test_the_check_can_be_turned_off(self):
        folder = self.project('MAIN_BRANCH=main\nENGLISH_ONLY=0\n')
        write(f'{folder}/a.md', f'{UKRAINIAN}\n')
        self.assertEqual(self.scan(folder, 'a.md').code, 0)


if __name__ == '__main__':
    unittest.main()
