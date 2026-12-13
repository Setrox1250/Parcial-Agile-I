#!/usr/bin/env bash
# Frontend en este equipo conectado a Supabase de producción (para probar la
# pasarela antes de tener hosting). Toma URL y llave pública de frontend/.env;
# las variables del entorno ganan a frontend/.env.local, que apunta a local.
set -euo pipefail

cd "$(dirname "$0")/../frontend"
leer() { grep "^$1=" .env | head -1 | cut -d= -f2- | tr -d "\"'\r"; }

export VITE_SUPABASE_URL="$(leer VITE_SUPABASE_URL)"
export VITE_SUPABASE_ANON_KEY="$(leer VITE_SUPABASE_ANON_KEY)"
export VITE_MOCK_DNI=0 VITE_MOCK_RUC=0

echo "Frontend en http://localhost:5181 contra $VITE_SUPABASE_URL (datos de PRODUCCIÓN)"
[ -d node_modules ] || npm ci
exec npx vite --port 5181 --strictPort
