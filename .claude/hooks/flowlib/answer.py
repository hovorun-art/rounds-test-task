"""What a hook answers to Claude Code: a decision on a tool call, extra context, a block, or nothing."""
from __future__ import annotations

from dataclasses import dataclass


@dataclass
class Result:
    out: dict | None = None  # JSON for stdout
    err: str = ''  # text for stderr
    code: int = 0  # exit code (2 feeds `err` back to the model)

    def _field(self, name, default):
        return ((self.out or {}).get('hookSpecificOutput') or {}).get(name, default)

    @property
    def decision(self):
        return self._field('permissionDecision', 'none')

    @property
    def reason(self):
        return self._field('permissionDecisionReason', '')

    @property
    def context(self):
        return self._field('additionalContext', '')


def decide(decision, reason):
    return Result({'hookSpecificOutput': {
        'hookEventName': 'PreToolUse', 'permissionDecision': decision, 'permissionDecisionReason': reason}})


def deny(reason):
    return decide('deny', reason)


def ask(reason):
    return decide('ask', reason)


def allow(reason):
    return decide('allow', reason)


def context(event, text):
    return Result({'hookSpecificOutput': {'hookEventName': event, 'additionalContext': text}})


def stop_block(reason):
    return Result({'decision': 'block', 'reason': reason})


def refuse(text):
    return Result(err=text, code=2)
