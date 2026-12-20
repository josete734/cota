#!/bin/zsh
set -eu
cd "${0:A:h}"
if [[ ! -x .venv/bin/python || ! -f out/index.html ]]; then
  print "Local installation incomplete. See README.md before starting Cota."
  exit 1
fi
exec .venv/bin/python -m cota --open
