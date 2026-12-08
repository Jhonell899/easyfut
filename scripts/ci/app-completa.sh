#!/usr/bin/env bash
# =============================================================================
# CI · App completa en un navegador (solo dentro de GitHub Actions)
#
# Levanta un Supabase VACÍO en la máquina de GitHub (con Mailpit, el buzón de prueba que
# recibe los códigos del correo), ejecuta todas las migraciones, crea un dueño, un admin y
# una cancha de prueba, compila la app contra ese Supabase y la recorre en Chromium como lo
# haría una persona (e2e/app-completa.spec.ts). Nunca toca testfut ni producción: las
# claves son las del Supabase local de esa máquina, que se borra al terminar.
#
# Uso (cada paso del workflow llama a uno):
#   bash scripts/ci/app-completa.sh instalar   # Playwright y Chromium (npm install --no-save)
#   bash scripts/ci/app-completa.sh levantar   # Supabase vacío + correo de prueba
#   bash scripts/ci/base-de-datos.sh migrar    # (el mismo de la revisión "Base de datos")
#   bash scripts/ci/app-completa.sh sembrar    # dueño, admin y cancha de prueba
#   npm run build                              # con la dirección y la clave pública locales
#   bash scripts/ci/app-completa.sh probar     # el recorrido completo en el navegador
#   bash scripts/ci/app-completa.sh apagar
# =============================================================================
set -Eeuo pipefail

RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$RAIZ"
SB_DIR="${SB_DIR:-${RUNNER_TEMP:-/tmp}/supabase-e2e}"

anotar() { # nivel título mensaje
  local m="$3"
  m="${m//'%'/'%25'}"; m="${m//$'\r'/'%0D'}"; m="${m//$'\n'/'%0A'}"
  echo "::$1 title=$2::$m"
}

# Si un comando falla, su línea sale en Annotations (los registros completos piden iniciar sesión)
trap 'anotar error "app-completa.sh ${PASO:-}" "Falló en la línea $LINENO: $BASH_COMMAND"' ERR

resumen() {
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then printf '%s\n' "$1" >> "$GITHUB_STEP_SUMMARY"; else printf '%s\n' "$1"; fi
}

guardar_env() { # variable valor
  export "$1=$2"
  if [ -n "${GITHUB_ENV:-}" ]; then echo "$1=$2" >> "$GITHUB_ENV"; fi
}

secreto() { # variable valor: como guardar_env, pero GitHub lo tapa en los registros
  echo "::add-mask::$2"
  guardar_env "$1" "$2"
}

psql_listo() {
  if ! command -v psql >/dev/null 2>&1; then
    sudo apt-get update -qq && sudo apt-get install -y -qq postgresql-client >/dev/null
  fi
}

instalar() {
  PASO=instalar
  # Solo en esta máquina: no se agregan a package.json
  npm install --no-save --no-audit --no-fund @playwright/test@1 qrcode@1
  npx playwright install --with-deps chromium
  npx playwright --version
}

levantar() {
  PASO=levantar
  psql_listo
  supabase --version
  mkdir -p "$SB_DIR"
  cd "$SB_DIR"
  supabase init --force < /dev/null > /dev/null

  # Las plantillas de correo de EasyFut (traen el código de 6 dígitos)
  mkdir -p supabase/plantillas
  cp "$RAIZ"/supabase/plantillas/*.html supabase/plantillas/

  # Como en producción: el registro se confirma con el código del correo. Sin los límites
  # de correos por hora (la prueba manda varios) y con la app en localhost:3000.
  local ajuste
  if ! ajuste="$(python3 - supabase/config.toml 2>&1 <<'PY'
import re, sys, pathlib

p = pathlib.Path(sys.argv[1])
t = p.read_text(encoding="utf-8")

def poner(t, seccion, clave, valor):
    m = re.search(r"(?m)^\[" + re.escape(seccion) + r"\][ \t]*$", t)
    if not m:
        print(f"config.toml no tenía [{seccion}]: se agrega")
        return t + f"\n[{seccion}]\n{clave} = {valor}\n"
    ini = m.end()
    sig = re.search(r"(?m)^\[", t[ini:])
    fin = ini + sig.start() if sig else len(t)
    bloque = t[ini:fin]
    nuevo, n = re.subn(r"(?m)^#?[ \t]*" + re.escape(clave) + r"[ \t]*=.*$", f"{clave} = {valor}", bloque, count=1)
    if n == 0:
        nuevo = f"\n{clave} = {valor}" + bloque
    return t[:ini] + nuevo + t[fin:]

t = poner(t, "auth", "site_url", '"http://localhost:3000"')
t = poner(t, "auth", "additional_redirect_urls", '["http://localhost:3000/**", "http://127.0.0.1:3000/**"]')
t = poner(t, "auth.email", "enable_confirmations", "true")
t = poner(t, "auth.email", "max_frequency", '"1s"')
for clave in ("email_sent", "sign_in_sign_ups", "token_verifications", "token_refresh"):
    t = poner(t, "auth.rate_limit", clave, "1000")

if "[auth.email.template.confirmation]" not in t:
    t += '''
[auth.email.template.confirmation]
subject = "Tu código de EasyFut: {{ .Token }}"
content_path = "./supabase/plantillas/confirmar_registro.html"

[auth.email.template.magic_link]
subject = "Código para entrar a EasyFut: {{ .Token }}"
content_path = "./supabase/plantillas/codigo_ingreso.html"
'''
p.write_text(t, encoding="utf-8")
print("config.toml listo")
PY
)"; then
    anotar error "Ajustar config.toml" "$ajuste $(pwd): $(ls -la supabase 2>&1)"
    return 1
  fi
  echo "$ajuste"

  # Lo que usa la app: base, cuentas, archivos, tiempo real, API y el buzón de prueba
  local registro="${RUNNER_TEMP:-/tmp}/supabase-start.log" salida=0
  set +e
  supabase start -x studio,imgproxy,edge-runtime,logflare,vector,supavisor,postgres-meta 2>&1 | tee "$registro"
  salida="${PIPESTATUS[0]}"
  set -e
  if [ "$salida" -ne 0 ]; then
    anotar error "supabase start" "$(grep -v '^[[:space:]]*$' "$registro" | tail -25)"
    return 1
  fi

  local estado
  estado="$(supabase status -o env 2>/dev/null)"
  valor() { printf '%s\n' "$estado" | sed -n "s/^$1=\"\{0,1\}\([^\"]*\)\"\{0,1\}$/\1/p" | head -1; }

  local db api anon servicio correo
  db="$(valor DB_URL)"; api="$(valor API_URL)"
  anon="$(valor ANON_KEY)"; [ -n "$anon" ] || anon="$(valor PUBLISHABLE_KEY)"
  servicio="$(valor SERVICE_ROLE_KEY)"; [ -n "$servicio" ] || servicio="$(valor SECRET_KEY)"
  correo="$(valor MAILPIT_URL)"; [ -n "$correo" ] || correo="$(valor INBUCKET_URL)"
  if [ -z "$api" ] || [ -z "$anon" ] || [ -z "$servicio" ]; then
    anotar error "Supabase local" "supabase status no dio la dirección o las claves locales."
    return 1
  fi

  guardar_env SB_DIR "$SB_DIR"
  guardar_env DB_URL "${db:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}"
  guardar_env SUPABASE_URL "$api"
  guardar_env MAILPIT_URL "${correo:-http://127.0.0.1:54324}"
  secreto SUPABASE_ANON_KEY "$anon"
  secreto SB_SERVICIO "$servicio"
  # La app se compila con estas dos (las públicas del Supabase local)
  guardar_env NEXT_PUBLIC_SUPABASE_URL "$api"
  guardar_env NEXT_PUBLIC_SUPABASE_ANON_KEY "$anon"

  curl -sf "${correo:-http://127.0.0.1:54324}/api/v1/info" > /dev/null && echo "Buzón de prueba listo"
  psql "${db:-postgresql://postgres:postgres@127.0.0.1:54322/postgres}" -X -A -t -c "select 'Base lista: ' || version()"
}

# Cuenta confirmada creada con la API de administración del Supabase local. Devuelve su id.
crear_cuenta() { # correo clave nombre celular rol
  local cuerpo respuesta
  cuerpo="$(python3 -c 'import json,sys; c,k,n,t,r=sys.argv[1:6]; print(json.dumps({"email":c,"password":k,"email_confirm":True,"user_metadata":{"nombre":n,"celular":t,"rol":r}}))' "$@")"
  if ! respuesta="$(curl -sS --fail-with-body -X POST "$SUPABASE_URL/auth/v1/admin/users" \
    -H "apikey: $SB_SERVICIO" -H "Authorization: Bearer $SB_SERVICIO" -H "Content-Type: application/json" \
    -d "$cuerpo" 2>&1)"; then
    anotar error "Crear la cuenta $1" "$respuesta" >&2
    return 1
  fi
  printf '%s' "$respuesta" | python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])'
}

sembrar() {
  PASO=sembrar
  psql_listo
  local clave_d clave_a id_d id_a yape="911111111" cancha
  clave_d="Due-$(openssl rand -hex 12)"
  clave_a="Adm-$(openssl rand -hex 12)"
  echo "::add-mask::$clave_d"
  echo "::add-mask::$clave_a"

  id_d="$(crear_cuenta dueno@easyfut.test "$clave_d" "Dueño E2E" "$yape" dueno)"
  id_a="$(crear_cuenta admin@easyfut.test "$clave_a" "Admin E2E" 944444444 cliente)"

  if ! cancha="$(psql "$DB_URL" -X -q -A -t -v ON_ERROR_STOP=1 -v dueno="$id_d" -v admin="$id_a" -v yape="$yape" 2>&1 <<'SQL'
-- El dueño con su celular verificado y créditos; el admin; EasyFut sin SMS
update usuarios set celular_verificado = celular where id = :'dueno';
update usuarios set es_admin = true where id = :'admin';
update ajustes_easyfut set yape_numero = coalesce(yape_numero, '987654321'),
                           yape_titular = coalesce(yape_titular, 'EasyFut E2E'),
                           sms_activo = false
 where id = 1;
insert into movimientos_saldo (dueno_id, tipo, monto, detalle) values (:'dueno', 'ajuste', 20, 'Saldo de la prueba E2E');

-- La cancha: publicada, con Yape y titular, de 06:00 a 23:00 todos los días
insert into canchas (dueno_id, nombre, slug, deporte, direccion, distrito, duracion_turno_min, activa,
                     medios_pago, politica_cancelacion)
values (:'dueno', 'Cancha E2E', 'cancha-e2e', 'futbol', 'Av. Prueba 123', 'Lima', 60, true,
        jsonb_build_object('yape', :'yape', 'titular', 'Dueño E2E'), 'moderada');
insert into tarifas_horarias (cancha_id, dia_semana, hora_inicio, hora_fin, precio_hora)
select c.id, d, '06:00', '23:00', 50 from canchas c, generate_series(0, 6) d where c.slug = 'cancha-e2e';

select id from canchas where slug = 'cancha-e2e';
SQL
)"; then
    anotar error "Datos de prueba" "$cancha"
    return 1
  fi
  cancha="$(printf '%s\n' "$cancha" | tail -1 | tr -d '[:space:]')"
  [ -n "$cancha" ] || { anotar error "Datos de prueba" "No se creó la cancha de prueba."; return 1; }

  guardar_env E2E_SLUG cancha-e2e
  guardar_env E2E_CANCHA_ID "$cancha"
  guardar_env E2E_YAPE "$yape"
  guardar_env E2E_DUENO_CORREO dueno@easyfut.test
  guardar_env E2E_ADMIN_CORREO admin@easyfut.test
  secreto E2E_DUENO_CLAVE "$clave_d"
  secreto E2E_ADMIN_CLAVE "$clave_a"
  echo "Dueño, admin y cancha de prueba listos (cancha $cancha)"
}

probar() {
  PASO=probar
  local codigo=0
  set +e
  npx playwright test -c e2e/playwright.config.ts
  codigo=$?
  set -e

  # Resumen de la corrida: cada paso del recorrido con ✅ o ❌
  if [ -f e2e-resultados.json ]; then
    node - e2e-resultados.json <<'JS' > e2e-resumen.md || true
const fs = require("fs");
const r = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const filas = [];
const recorrer = (s) => {
  for (const sp of s.specs ?? []) {
    const res = sp.tests?.[0]?.results?.slice(-1)[0];
    const estado = res?.status ?? "skipped";
    const icono = estado === "passed" ? "✅" : estado === "skipped" ? "⏭️" : "❌";
    filas.push(`| ${icono} | ${sp.title} | ${res ? (res.duration / 1000).toFixed(1) + " s" : "—"} |`);
  }
  for (const h of s.suites ?? []) recorrer(h);
};
for (const s of r.suites ?? []) recorrer(s);
const bien = filas.filter((f) => f.startsWith("| ✅")).length;
console.log(`### ${bien === filas.length ? "✅" : "❌"} App completa en el navegador: ${bien} de ${filas.length} pasos bien\n`);
console.log("| | Paso | Tiempo |\n|---|---|---|");
console.log(filas.join("\n"));
JS
    cat e2e-resumen.md
    resumen "$(cat e2e-resumen.md)"
  fi
  if [ "$codigo" -eq 0 ]; then
    anotar notice "App completa" "El recorrido completo en el navegador pasó: visitante, jugador, dueño, QR y admin."
  else
    resumen ""
    resumen "Capturas, video y traza de lo que falló: abajo, en **Artifacts** (app-completa)."
  fi
  return "$codigo"
}

apagar() {
  if [ -d "$SB_DIR" ]; then cd "$SB_DIR" && supabase stop --no-backup || true; fi
}

case "${1:-}" in
  instalar|levantar|sembrar|probar|apagar) "$1" ;;
  *) echo "Uso: $0 instalar|levantar|sembrar|probar|apagar" >&2; exit 2 ;;
esac
