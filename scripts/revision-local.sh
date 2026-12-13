#!/usr/bin/env bash
# Entorno local de revisión manual: base propia con datos de ejemplo, funciones y
# frontend. No toca la base de desarrollo (proyecto "parcial-agile").
#
#   ./scripts/revision-local.sh               inicia (conserva lo que hayas hecho)
#   ./scripts/revision-local.sh --reiniciar   borra y vuelve a cargar los datos de ejemplo
#   ./scripts/revision-local.sh --dni-demo    "Nuevo crédito" sin gastar consultas de DNI/RUC
#   ./scripts/revision-local.sh --detener     apaga el entorno
#
# Las llaves se leen al iniciar: Mercado Pago y correo (Brevo) de supabase/functions/.env y los
# proveedores de DNI/RUC del .env de la raíz. Tras cambiarlas, vuelve a ejecutarlo.
set -euo pipefail

RAIZ="$(cd "$(dirname "$0")/.." && pwd)"
DIR="$RAIZ/.revision"
PROYECTO=revision-agile
PUERTO=5180
CLAVE='Demo2026!'
supa() { (cd "$DIR" && npx -y supabase@latest "$@"); }

REINICIAR=0; DNI_DEMO=0; DETENER=0; SIN_FRONTEND=0
for arg in "$@"; do
  case "$arg" in
    --reiniciar) REINICIAR=1 ;;
    --dni-demo) DNI_DEMO=1 ;;
    --detener) DETENER=1 ;;
    --sin-frontend) SIN_FRONTEND=1 ;;
    *) echo "Opción desconocida: $arg" >&2; exit 1 ;;
  esac
done

mkdir -p "$DIR/supabase/functions" "$DIR/supabase/migrations"
sed "s/^project_id = .*/project_id = \"$PROYECTO\"/; s/^port = 54329/port = 55329/" \
  "$RAIZ/supabase/config.toml" > "$DIR/supabase/config.toml"
cat >> "$DIR/supabase/config.toml" <<'TOML'

[api]
port = 55321

[db]
port = 55322
shadow_port = 55320

[local_smtp]
port = 55324

[edge_runtime]
inspector_port = 8183
TOML

if [ "$DETENER" = 1 ]; then supa stop; exit 0; fi

rsync -a --delete "$RAIZ/supabase/migrations/" "$DIR/supabase/migrations/"
rsync -a --delete --exclude .env "$RAIZ/supabase/functions/" "$DIR/supabase/functions/"

# Solo las variables que usan las funciones y que tengan valor.
SECRETOS="$DIR/supabase/functions/.env"
(umask 077; : > "$SECRETOS")
for origen in "$RAIZ/.env" "$RAIZ/supabase/functions/.env"; do
  [ -f "$origen" ] || continue
  grep -E '^(SCRALL_API_KEY|APISPERU_API_KEY|JSONPE_API_TOKEN|MERCADOPAGO_[A-Z_]+|CULQI_[A-Z_]+|PASARELA_PROVEEDORES|BREVO_API_KEY|CORREO_REMITENTE[A-Z_]*)=.+' "$origen" >> "$SECRETOS" || true
done

if [ "$REINICIAR" = 1 ]; then supa stop --no-backup >/dev/null 2>&1 || true
else supa stop >/dev/null 2>&1 || true; fi
echo "Iniciando Supabase de revisión (la primera vez tarda unos minutos)…"
supa start >"$DIR/inicio.log" 2>&1 || { tail -20 "$DIR/inicio.log"; exit 1; }
supa migration up --local >>"$DIR/inicio.log" 2>&1 || { tail -20 "$DIR/inicio.log"; exit 1; }

eval "$(supa status -o env 2>/dev/null | grep -E '^(API_URL|ANON_KEY|SERVICE_ROLE_KEY)=')"
sql() { docker exec -i "supabase_db_$PROYECTO" psql -U postgres -d postgres -q -v ON_ERROR_STOP=1 "$@"; }

sql -c 'UPDATE public.configuracion_originacion SET modo_demo = true WHERE id;'

if [ "$(sql -Atc 'select count(*) from public.perfiles')" = 0 ]; then
  echo "Cargando usuarios y préstamos de ejemplo…"
  for correo in supervisor@castillo.test admin@castillo.test; do
    curl -sf --retry 20 --retry-delay 2 --retry-all-errors -o /dev/null -X POST "$API_URL/auth/v1/admin/users" \
      -H "apikey: $SERVICE_ROLE_KEY" -H "Authorization: Bearer $SERVICE_ROLE_KEY" -H 'Content-Type: application/json' \
      -d "{\"email\":\"$correo\",\"password\":\"$CLAVE\",\"email_confirm\":true}"
  done
  sql -f - < "$RAIZ/scripts/revision-seed.sql" >/dev/null
fi

if grep -q '^MERCADOPAGO_ACCESS_TOKEN=' "$SECRETOS" && grep -q '^MERCADOPAGO_PUBLIC_KEY=' "$SECRETOS"; then
  PASARELA="Mercado Pago configurado (tarjeta y Yape en línea)"
else
  PASARELA="SIN llaves de Mercado Pago: complétalas en supabase/functions/.env y vuelve a ejecutar"
fi

cat <<INFO

  Aplicación   http://localhost:$PUERTO
  Originación  Demo: sin cotejo presencial y con fechas anteriores permitidas
  Supervisor   supervisor@castillo.test   $CLAVE   (Trujillo, caja abierta)
  Admin        admin@castillo.test        $CLAVE
  Pasarela     $PASARELA
  DNI/RUC      $([ "$DNI_DEMO" = 1 ] && echo "demostración (DNI 12345678)" || echo "consulta real al proveedor")

INFO

[ "$SIN_FRONTEND" = 1 ] && exit 0
cd "$RAIZ/frontend"
[ -d node_modules ] || npm ci
VITE_SUPABASE_URL="$API_URL" VITE_SUPABASE_ANON_KEY="$ANON_KEY" \
VITE_MOCK_DNI="$DNI_DEMO" VITE_MOCK_RUC="$DNI_DEMO" \
  exec npx vite --port "$PUERTO" --strictPort
