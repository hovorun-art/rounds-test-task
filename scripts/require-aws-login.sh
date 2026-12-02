#!/bin/sh
# Stops a deploy command before it changes anything when the shell has no AWS login.
if ! aws sts get-caller-identity >/dev/null 2>&1; then
  echo "No AWS login in this shell. Log in first: aws login (or aws configure sso), then run the command again." >&2
  exit 1
fi
