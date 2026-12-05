#!/usr/bin/env bash
# =============================================================================
# CI · Base de datos desechable (solo dentro de GitHub Actions)
#
# Levanta un Supabase VACÍO en la máquina de GitHub, ejecuta todas las migraciones
# (supabase/migrations, de la 001 a la última) como lo harías tú en el SQL Editor y
# corre supabase/pruebas/flujo_completo.sql. Nunca toca testfut ni producción: no usa
# ninguna clave. Al terminar la máquina se borra.
#
# Uso (cada paso del workflow llama a uno):
#   bash scripts/ci/base-de-datos.sh copias     # cada migración tiene su copia idéntica
#   bash scripts/ci/base-de-datos.sh levantar   # Supabase vacío (Docker)
#   bash scripts/ci/base-de-datos.sh migrar     # 001 → última, en orden; para en la primera que falla
#   bash scripts/ci/base-de-datos.sh revisar    # revisar_produccion.sql: todas ✅
#   bash scripts/ci/base-de-datos.sh prueba     # flujo_completo.sql: "N de N pruebas bien"
#   bash scripts/ci/base-de-datos.sh apagar
# =============================================================================
set -euo pipefail

RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$RAIZ"
SB_DIR="${SB_DIR:-${RUNNER_TEMP:-/tmp}/supabase-ci}"
DB_URL="${DB_URL:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}"

# Aviso de GitHub (sale en la pestaña del pull request y en el resumen de la corrida)
anotar() { # nivel archivo título mensaje
  local m="$4"
  m="${m//'%'/'%25'}"; m="${m//$'\r'/'%0D'}"; m="${m//$'\n'/'%0A'}"
  if [ -n "$2" ]; then echo "::$1 file=$2,title=$3::$m"; else echo "::$1 title=$3::$m"; fi
}

resumen() { # texto para el resumen de la corrida
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then printf '%s\n' "$1" >> "$GITHUB_STEP_SUMMARY"; else printf '%s\n' "$1"; fi
}

guardar_env() { # variable valor (para los pasos siguientes)
  if [ -n "${GITHUB_ENV:-}" ]; then echo "$1=$2" >> "$GITHUB_ENV"; fi
}

psql_listo() {
  if ! command -v psql >/dev/null 2>&1; then
    sudo apt-get update -qq && sudo apt-get install -y -qq postgresql-client >/dev/null
  fi
}

copias() {
  local mal=0 f n
  for f in supabase/migraciones/[0-9][0-9][0-9]_*.sql; do
    n="$(basename "$f")"
    if [ ! -f "supabase/migrations/$n" ]; then
      anotar error "$f" "Falta la copia" "Copia esta migración en supabase/migrations/$n (idéntica)."
      mal=1
    elif ! cmp -s <(tr -d '\r' < "$f") <(tr -d '\r' < "supabase/migrations/$n"); then  # sin contar los fin de línea de Windows
      anotar error "supabase/migrations/$n" "Copia distinta" "No es idéntica a $f. Vuelve a copiarla."
      mal=1
    fi
  done
  for f in supabase/migrations/*.sql; do
    n="$(basename "$f")"
    if [ ! -f "supabase/migraciones/$n" ]; then
      anotar error "$f" "Sin original" "No existe en supabase/migraciones/. Las migraciones se escriben ahí y se copian aquí."
      mal=1
    fi
  done
  if [ "$mal" -eq 0 ]; then echo "Las $(ls supabase/migrations/*.sql | wc -l) migraciones tienen su copia idéntica."; fi
  return "$mal"
}

levantar() {
  psql_listo
  supabase --version
  mkdir -p "$SB_DIR"
  cd "$SB_DIR"
  # Proyecto vacío: sin migraciones propias (las ejecutamos después, una por una)
  supabase init --force < /dev/null > /dev/null
  # Solo lo que usan las migraciones: la base, cuentas (auth), archivos (storage) y la API
  supabase start -x studio,imgproxy,edge-runtime,logflare,vector,mailpit,supavisor,postgres-meta
  local url
  url="$(supabase status -o env 2>/dev/null | sed -n 's/^DB_URL="\{0,1\}\([^"]*\)"\{0,1\}$/\1/p' | head -1)"
  if [ -n "$url" ]; then DB_URL="$url"; fi
  guardar_env SB_DIR "$SB_DIR"
  guardar_env DB_URL "$DB_URL"
  psql "$DB_URL" -X -A -t -c "select 'Base lista: ' || version()"
}

migrar() {
  psql_listo
  local f n out total=0
  for f in $(ls supabase/migrations/*.sql | sort); do
    n="$(basename "$f")"
    echo "::group::$n"
    if ! out="$(psql "$DB_URL" -X -q -v ON_ERROR_STOP=1 -f "$f" 2>&1)"; then
      printf '%s\n' "$out"
      echo "::endgroup::"
      anotar error "$f" "Falló la migración $n" \
        "En una base vacía, como si la ejecutaras en el SQL Editor:
$(printf '%s\n' "$out" | grep -E 'ERROR|DETAIL|HINT|CONTEXT|LINE' | head -8)"
      resumen "### ❌ Migraciones: falló \`$n\`"
      return 1
    fi
    printf '%s\n' "$out" | grep -vE '^(BEGIN|COMMIT)$' | tail -20 || true
    echo "::endgroup::"
    total=$((total + 1))
  done
  echo "Migraciones ejecutadas: $total"
  anotar notice "" "Migraciones" "Las $total migraciones se ejecutaron en una base vacía."
  resumen "### ✅ Migraciones: las $total se ejecutaron en una base vacía"
}

revisar() {
  psql_listo
  local out ultima
  out="$(psql "$DB_URL" -X -A -t -F ' | ' -v ON_ERROR_STOP=1 -f supabase/pruebas/revisar_produccion.sql)"
  printf '%s\n' "$out"
  if printf '%s\n' "$out" | grep -q '⏳'; then
    anotar error "supabase/pruebas/revisar_produccion.sql" "Pieza que no aparece" \
      "Después de ejecutar todas las migraciones, revisar_produccion.sql todavía marca ⏳:
$(printf '%s\n' "$out" | grep '⏳')"
    return 1
  fi
  ultima="$(ls supabase/migrations/*.sql | sort | tail -1 | xargs basename | cut -c1-3)"
  if ! printf '%s\n' "$out" | grep -q "^$ultima "; then
    anotar error "supabase/pruebas/revisar_produccion.sql" "Falta la $ultima" \
      "Agrega la migración $ultima a revisar_produccion.sql (una pieza que la migración crea)."
    return 1
  fi
  if ! grep -q "FALTA LA MIGRACIÓN $ultima" supabase/pruebas/flujo_completo.sql; then
    anotar warning "supabase/pruebas/flujo_completo.sql" "Sin pruebas de la $ultima" \
      "flujo_completo.sql no menciona la migración $ultima: agrega su aviso y sus pruebas."
  fi
  resumen "### ✅ revisar_produccion.sql: todas ✅ hasta la $ultima"
}

prueba() {
  psql_listo
  local out linea bien total fallas n=0
  set +e
  out="$(psql "$DB_URL" -X -1 -v ON_ERROR_STOP=1 -f supabase/pruebas/flujo_completo.sql 2>&1)"
  set -e
  linea="$(printf '%s\n' "$out" | grep -oE 'RESULTADO: [0-9]+ de [0-9]+' | head -1 || true)"
  if [ -z "$linea" ]; then
    printf '%s\n' "$out" | tail -40
    anotar error "supabase/pruebas/flujo_completo.sql" "La prueba completa no terminó" \
      "$(printf '%s\n' "$out" | grep -E 'ERROR|LINE|CONTEXT' | head -6)"
    resumen "### ❌ Prueba completa: no llegó al resultado"
    return 1
  fi
  bien="$(echo "$linea" | awk '{print $2}')"
  total="$(echo "$linea" | awk '{print $4}')"
  echo "$linea"
  anotar notice "" "Prueba completa" "$bien de $total pruebas bien"
  if [ "$bien" != "$total" ]; then
    fallas="$(printf '%s\n' "$out" | grep -E '^✗ ' || true)"
    printf '%s\n' "$fallas"
    while IFS= read -r f; do
      [ -z "$f" ] && continue
      n=$((n + 1))
      if [ "$n" -le 10 ]; then anotar error "supabase/pruebas/flujo_completo.sql" "Prueba que falló" "$f"; fi
    done <<< "$fallas"
    resumen "### ❌ Prueba completa: $bien de $total pruebas bien"
    resumen ""
    resumen '```'
    resumen "$fallas"
    resumen '```'
    return 1
  fi
  resumen "### ✅ Prueba completa: $bien de $total pruebas bien"
}

apagar() {
  if [ -d "$SB_DIR" ]; then cd "$SB_DIR" && supabase stop --no-backup || true; fi
}

case "${1:-}" in
  copias|levantar|migrar|revisar|prueba|apagar) "$1" ;;
  *) echo "Uso: $0 copias|levantar|migrar|revisar|prueba|apagar" >&2; exit 2 ;;
esac
