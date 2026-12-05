#!/usr/bin/env bash
# =============================================================================
# CI · Pull request a main: si trae migraciones nuevas, deben estar ejecutadas en
# PRODUCCIÓN antes del merge (la base va antes que el código: docs/publicar.md).
#
# GitHub no puede entrar a producción (no tiene su clave, a propósito), así que lo
# confirmas tú marcando en la descripción del pull request:
#   - [x] Ya ejecuté las migraciones nuevas en producción
#
# Variables (las pone el workflow): BASE = commit de main; CUERPO = descripción del PR.
# =============================================================================
set -euo pipefail
cd "$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"

resumen() { if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then printf '%s\n' "$1" >> "$GITHUB_STEP_SUMMARY"; else printf '%s\n' "$1"; fi; }

nuevas="$(git diff --name-only --diff-filter=A "${BASE:?falta BASE}...HEAD" -- 'supabase/migraciones/[0-9]*.sql' | sort)"
if [ -z "$nuevas" ]; then
  echo "Este cambio no trae migraciones nuevas."
  resumen "### ✅ Sin migraciones nuevas"
  exit 0
fi

echo "Migraciones nuevas en este cambio:"
printf '  %s\n' $nuevas
resumen "### Migraciones nuevas en este cambio"
resumen ""
for f in $nuevas; do resumen "- \`$(basename "$f")\`"; done
resumen ""

if printf '%s' "${CUERPO:-}" | grep -qiE '\[x\][[:space:]]*Ya ejecuté las migraciones'; then
  echo "Marcado: ya se ejecutaron en producción."
  resumen "✅ Marcaste que ya las ejecutaste en producción. Puedes hacer el merge."
  exit 0
fi

lista="$(for f in $nuevas; do basename "$f"; done | paste -sd ' ' -)"
echo "::error title=Migraciones sin ejecutar en producción::Ejecuta en producción, en orden: ${lista}. Luego marca en la descripción del pull request: - [x] Ya ejecuté las migraciones nuevas en producción"
resumen "❌ Antes del merge: ejecútalas en producción **en orden** (docs/publicar.md, paso 3) y marca en la descripción del pull request **[x] Ya ejecuté las migraciones nuevas en producción**."
exit 1
