"""guard_images: the base distribution of an image is the user's call."""
import os
import unittest

from checks import guard_images
from tests.support import Project, TempDirs, bash, tool_event, write

DOCKERFILE = '''FROM dhi.io/node:26.13.0-alpine3.23-dev@sha256:aaa AS install
RUN npm ci
FROM install AS migrate
FROM dhi.io/node:26.13.0-alpine3.23@sha256:bbb
'''
COMPOSE = '''services:
  postgres:
    image: "${REGISTRY:?REGISTRY is not set}/postgres:18.7-alpine3.23@sha256:ccc"
  server:
    image: "${REGISTRY:?REGISTRY is not set}/server:${TAG:?TAG is not set}"
'''
REWRITE = 'FROM ubuntu:noble\n'


class GuardImagesTest(TempDirs):
    def decision(self, file, content, make_event):
        folder = self.tmp()
        path = os.path.join(folder, file)
        write(path, content)
        return guard_images.check(make_event(path), Project(folder)).decision

    def edit(self, old, new):
        return lambda path: tool_event('Edit', file_path=path, old_string=old, new_string=new)

    def test_cases(self):
        cases = [
            ('alpine to debian in a Dockerfile asks', 'Dockerfile', DOCKERFILE,
             self.edit('node:26.13.0-alpine3.23@sha256:bbb', 'node:26.13.0-bookworm-slim@sha256:ddd'), 'ask'),
            ('alpine to the default tag in a Dockerfile asks', 'Dockerfile', DOCKERFILE,
             self.edit('node:26.13.0-alpine3.23@sha256:bbb', 'node:26.13.0@sha256:ddd'), 'ask'),
            ('an alpine version bump passes', 'Dockerfile', DOCKERFILE,
             self.edit('node:26.13.0-alpine3.23@sha256:bbb', 'node:26.14.0-alpine3.24@sha256:ddd'), 'none'),
            ('a new image of another distribution asks', 'Dockerfile', DOCKERFILE,
             self.edit('RUN npm ci', 'RUN npm ci\nFROM debian:trixie AS tools'), 'ask'),
            ('an edit that touches no image passes', 'Dockerfile', DOCKERFILE,
             self.edit('RUN npm ci', 'RUN npm ci --omit=dev'), 'none'),
            ('alpine to debian in a Compose file asks', 'compose.aws.yaml', COMPOSE,
             self.edit('postgres:18.7-alpine3.23@sha256:ccc', 'postgres:18.7-bookworm@sha256:eee'), 'ask'),
            ('a new tag of our own image passes', 'compose.aws.yaml', COMPOSE,
             self.edit('server:${TAG', 'server2:${TAG'), 'none'),
            ('rewriting a Dockerfile with another distribution asks', 'Dockerfile', DOCKERFILE,
             lambda path: tool_event('Write', file_path=path, content=REWRITE), 'ask'),
            ('another file passes', 'notes.md', 'image: node:26-alpine', self.edit('alpine', 'bookworm'), 'none'),
        ]
        for name, file, content, make_event, expected in cases:
            with self.subTest(name):
                self.assertEqual(self.decision(file, content, make_event), expected)

    def test_bash_commands(self):
        cases = [
            ('sed -i on a Dockerfile asks', 'sed -i "" s/alpine/bookworm/ apps/server/Dockerfile', 'ask'),
            ('a redirect into a Compose file asks', 'cat x > compose.yaml', 'ask'),
            ('reading a Dockerfile passes', 'cat apps/server/Dockerfile | grep FROM', 'none'),
            ('a compose run logging to a file passes', 'docker compose -f compose.yaml up > up.log', 'none'),
            ('a quoted note that mentions a Dockerfile after an arrow, appended to another file, passes',
             "printf '%s\\n' '- alpine -> Dockerfile is not covered' >> findings.md", 'none'),
            ('a heredoc commit message that mentions a Compose file passes',
             'git commit -m "$(cat <<\'EOF\'\nfix: x > compose.yaml\nEOF\n)"', 'none'),
            ('tee -a into a Dockerfile asks', 'echo x | tee -a apps/server/Dockerfile', 'ask'),
            ('cp onto a Compose file asks', 'cp new.yaml compose.aws.yaml', 'ask'),
            ('mv onto a Dockerfile asks', 'mv tmp Dockerfile', 'ask'),
            ('perl -i on a Dockerfile asks', "perl -pi -e 's/a/b/' Dockerfile", 'ask'),
            ('an append after cd into a Compose file asks', 'cd apps && echo x >> compose.yaml', 'ask'),
            ('a command that cannot be parsed and redirects into a Dockerfile asks', 'echo "x > Dockerfile', 'ask'),
        ]
        for name, command, expected in cases:
            with self.subTest(name):
                self.assertEqual(guard_images.check(bash(command, '/'), Project('/')).decision, expected)

    def test_an_ask_says_what_passes(self):
        result = guard_images.check(bash('cat x > compose.yaml', '/'), Project('/'))
        self.assertIn('version bump inside it passes', result.reason)


if __name__ == '__main__':
    unittest.main()
