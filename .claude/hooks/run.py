#!/usr/bin/env python3
"""Entry point of every flow hook: `run.py <check> [args]`, the event JSON on stdin.

The hooks need Python 3.12. This file is the only one that must also start under an older `python3` (the system one
of macOS is 3.9): it then re-launches itself under `python3.12`, or, when there is none, refuses like a guard that
cannot run. So keep this file free of syntax newer than 3.9.

`checks/<check>.py` holds one hook: `check(event, project, *args)` returns a flowlib.answer.Result. A guard that
cannot run (a broken module, an unreadable event, an error in its check) is answered with its FAIL_CLOSED decision
instead of passing the call unchecked: Claude Code treats a crash (exit 1) as "no objection"."""
import importlib
import json
import os
import shutil
import sys
import traceback

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

REQUIRED_PYTHON = (3, 12)
FAIL_CLOSED = {
    'guard_main': ('deny', 'Blocked: the guard_main hook could not run its check (see the hook error output), so the '
                           'call is denied instead of passing unchecked. Tell the user.'),
    'gate_files': ('deny', 'Blocked: the gate_files hook could not run its check (see the hook error output), so the '
                           'call is denied instead of passing unchecked. Tell the user.'),
    'guard_git': ('ask', 'Project rule: the guard_git hook could not check this command, so it needs the approval of '
                         'the user.'),
    'guard_images': ('ask', 'Project rule: the guard_images hook could not check this call, so it needs the approval '
                            'of the user.'),
}


def failure(name, why=''):
    """The answer of a hook that could not run: its guard decision (with `why` added), or nothing."""
    from flowlib import answer
    if name in FAIL_CLOSED:
        decision, reason = FAIL_CLOSED[name]
        return answer.decide(decision, (reason + ' ' + why).strip())
    return answer.Result()


def run(name, args, raw, project):
    """The Result of hook `name` for the event in `raw`."""
    try:
        module = importlib.import_module('checks.' + name)
        event = json.loads(raw) if raw.strip() else {}
        return module.check(event, project, *args)
    except Exception:
        traceback.print_exc()
        return failure(name)


def wants_stdin(name, args):
    try:
        return importlib.import_module('checks.' + name).reads_event(args)
    except Exception:
        return True


def emit(result):
    if result.out:
        print(json.dumps(result.out))
    if result.err:
        print(result.err, file=sys.stderr)
    sys.exit(result.code)


def require_python(name):
    """Go on under Python 3.12: re-launch under `python3.12` when this python3 is older, else refuse."""
    if sys.version_info >= REQUIRED_PYTHON:
        return
    newer = shutil.which('python3.12')
    if newer and not os.environ.get('FLOW_HOOK_RELAUNCHED'):
        os.environ['FLOW_HOOK_RELAUNCHED'] = '1'
        os.execv(newer, [newer, *sys.argv])
    found = '.'.join(str(part) for part in sys.version_info[:3])
    emit(failure(name, f'The flow hooks need Python 3.12, but python3 is {found} and there is no python3.12 on the '
                       'PATH of the hooks. Install Python 3.12 (for example `brew install python@3.12`).'))


def main():
    name, args = sys.argv[1], sys.argv[2:]
    try:
        require_python(name)
        from flowlib.conf import Project
        raw = sys.stdin.read() if wants_stdin(name, args) else ''
        emit(run(name, args, raw, Project.from_env()))
    except SystemExit:
        raise
    except Exception:
        traceback.print_exc()
        emit(failure(name))


if __name__ == '__main__':
    main()
