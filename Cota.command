#!/bin/zsh
set -eu
cd "${0:A:h}"
if [[ ! -x .venv/bin/python || ! -f out/index.html ]]; then
  print "Falta la instalación local. Consulta README.md antes de iniciar Cota."
  exit 1
fi
exec .venv/bin/python -m cota --open
