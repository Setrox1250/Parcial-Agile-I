#!/usr/bin/env bash
# CP-16: la prueba crea identificadores únicos y limpia solo sus propios datos.
set -euo pipefail
exec python3 "$(dirname "$0")/cupo_concurrencia.py"
