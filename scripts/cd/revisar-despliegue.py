#!/usr/bin/env python3
"""
CD · Revisa un despliegue de Vercel ya publicado (lo lanza .github/workflows/cd-despliegue.yml).

Solo LEE la página pública, como cualquier visitante: no entra a ninguna cuenta ni usa claves
de la base. Revisa que:
  1. Las páginas públicas respondan (portada, legales, ingresar, registro) y una que no
     existe dé 404.
  2. El panel del dueño y el del admin manden a /ingresar sin sesión.
  3. Estén las cabeceras de seguridad (next.config.ts).
  4. En lo que descarga el navegador (HTML y JavaScript) no haya ninguna clave secreta: ni
     la service_role de Supabase, ni una sb_secret_, ni una llave privada.
  5. La app esté conectada a un Supabase de verdad (no a la dirección de relleno de la CI ni
     a uno local). Si configuras la variable SUPABASE_REF_PRODUCCION, además: producción usa
     esa base y las direcciones de prueba NO (deben usar testfut).

Variables: URL_DESPLIEGUE, ENTORNO (Production o Preview), y opcionales URL_PRODUCCION,
VERCEL_BYPASS (si las direcciones de prueba están protegidas) y SUPABASE_REF_PRODUCCION.
"""
import base64
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

ERRORES: list[str] = []
FILAS: list[str] = []


def anotar(nivel: str, titulo: str, mensaje: str) -> None:
    m = mensaje.replace("%", "%25").replace("\r", "%0D").replace("\n", "%0A")
    print(f"::{nivel} title={titulo}::{m}", flush=True)


def fila(ok: bool, que: str, detalle: str = "") -> None:
    FILAS.append(f"| {'✅' if ok else '❌'} | {que} | {detalle} |")
    print(f"{'✓' if ok else '✗'} {que}{' · ' + detalle if detalle else ''}", flush=True)
    if not ok:
        ERRORES.append(que)
        anotar("error", "Despliegue", f"{que}{': ' + detalle if detalle else ''}")


class SinRedirigir(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):  # noqa: D401 - se devuelve la redirección tal cual
        return None


ABRIR = urllib.request.build_opener(SinRedirigir)


def pedir(url: str, cabeceras: dict[str, str]) -> tuple[int, dict[str, str], bytes, float]:
    inicio = time.monotonic()
    req = urllib.request.Request(url, headers={"User-Agent": "EasyFut-CD/1.0", **cabeceras})
    try:
        with ABRIR.open(req, timeout=30) as r:
            cuerpo = r.read(8_000_000)
            return r.status, {k.lower(): v for k, v in r.headers.items()}, cuerpo, time.monotonic() - inicio
    except urllib.error.HTTPError as e:
        return e.code, {k.lower(): v for k, v in e.headers.items()}, e.read(2_000_000), time.monotonic() - inicio
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        # Sin respuesta (no existe, caída, certificado): cuenta como estado 0
        anotar("warning", "Sin respuesta", f"{url}: {e}")
        return 0, {}, b"", time.monotonic() - inicio


def payload_jwt(token: str) -> dict:
    try:
        parte = token.split(".")[1]
        parte += "=" * (-len(parte) % 4)
        return json.loads(base64.urlsafe_b64decode(parte))
    except Exception:  # noqa: BLE001 - no era un JWT
        return {}


def main() -> int:
    entorno = os.environ.get("ENTORNO", "").strip() or "Preview"
    produccion = "production" in entorno.lower()
    url = (os.environ.get("URL_PRODUCCION", "").strip() if produccion else "") or os.environ.get("URL_DESPLIEGUE", "").strip()
    if not re.match(r"^https://[^\s/]+", url):
        anotar("error", "Despliegue", f"Dirección no válida para revisar: {url!r}")
        return 1
    base = url.rstrip("/")
    cab: dict[str, str] = {}
    if os.environ.get("VERCEL_BYPASS"):
        cab["x-vercel-protection-bypass"] = os.environ["VERCEL_BYPASS"]
    print(f"Revisando {base} ({entorno})", flush=True)

    # 1. Portada (y si la dirección de prueba está protegida por Vercel)
    estado, h, html, segundos = pedir(base + "/", cab)
    if estado in (401, 403) and ("vercel" in h.get("server", "").lower() or b"Vercel" in html):
        anotar(
            "notice",
            "Despliegue protegido",
            "Vercel pide iniciar sesión para ver esta dirección (Deployment Protection). Para revisarla, crea el "
            "secreto VERCEL_BYPASS en GitHub (docs/ci-cd.md).",
        )
        resumen(base, entorno, protegido=True)
        return 0
    fila(estado == 200, "Portada responde", f"{estado} en {segundos:.1f} s")
    if segundos > 4:
        anotar("warning", "Despliegue lento", f"La portada tardó {segundos:.1f} s.")

    # 2. Cabeceras de seguridad (next.config.ts)
    csp = h.get("content-security-policy", "")
    fila(h.get("x-frame-options", "").upper() == "DENY", "Cabecera X-Frame-Options: DENY")
    fila("frame-ancestors 'none'" in csp, "Content-Security-Policy con frame-ancestors 'none'")
    fila(h.get("x-content-type-options", "").lower() == "nosniff", "Cabecera X-Content-Type-Options: nosniff")
    fila(bool(h.get("referrer-policy")), "Cabecera Referrer-Policy")
    fila("camera=()" in h.get("permissions-policy", ""), "Cabecera Permissions-Policy (sin cámara ni micrófono)")
    fila("max-age=" in h.get("strict-transport-security", ""), "Cabecera Strict-Transport-Security (solo HTTPS)")

    # 3. Páginas públicas, una que no existe y las privadas
    paginas_html = [html]
    for ruta in ["/terminos", "/privacidad", "/ingresar", "/registro", "/recuperar"]:
        e, _, cuerpo, _ = pedir(base + ruta, cab)
        fila(e == 200, f"Página {ruta}", str(e))
        if ruta in ("/ingresar", "/registro"):
            paginas_html.append(cuerpo)
    e, _, _, _ = pedir(base + "/esta-pagina-no-existe", cab)
    fila(e == 404, "Una página que no existe da 404", str(e))
    for ruta in ["/panel", "/admin"]:
        e, hh, _, _ = pedir(base + ruta, cab)
        destino = hh.get("location", "")
        fila(300 <= e < 400 and "/ingresar" in destino, f"{ruta} sin sesión manda a /ingresar", f"{e} → {destino or '—'}")
    e, _, cuerpo, _ = pedir(base + "/api/dispositivo", cab)
    try:
        confiable = json.loads(cuerpo).get("confiable")
    except Exception:  # noqa: BLE001
        confiable = "?"
    fila(e == 200 and confiable is False, "/api/dispositivo sin sesión: no es de confianza", f"{e} · {confiable}")

    # 4. Lo que descarga el navegador: HTML + JavaScript de la app
    scripts: list[str] = []
    for pagina in paginas_html:
        for src in re.findall(rb'src="(/_next/static/[^"]+\.js)"', pagina):
            s = src.decode()
            if s not in scripts:
                scripts.append(s)
    textos = [p.decode("utf-8", "replace") for p in paginas_html]
    for s in scripts[:120]:
        e, _, cuerpo, _ = pedir(base + s, cab)
        if e == 200:
            textos.append(cuerpo.decode("utf-8", "replace"))
    todo = "\n".join(textos)
    fila(len(scripts) > 0, "Se leyó el JavaScript de la app", f"{len(scripts)} archivos")

    servicio = [t for t in re.findall(r"eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}", todo)
                if payload_jwt(t).get("role") == "service_role"]
    fila(not servicio, "Sin la clave service_role de Supabase en el navegador")
    fila(not re.search(r"sb_secret_[A-Za-z0-9_-]{10,}", todo), "Sin claves sb_secret_ en el navegador")
    fila(not re.search(r"-----BEGIN [A-Z ]*PRIVATE KEY-----", todo), "Sin llaves privadas en el navegador")

    # 5. ¿A qué Supabase está conectada?
    refs = set(re.findall(r"https://([a-z0-9]{20})\.supabase\.co", todo))
    relleno = "ejemplo.supabase.co" in todo
    local = bool(re.search(r"(127\.0\.0\.1|localhost):54321", todo))
    fila(bool(refs) and not relleno and not local, "Conectada a un Supabase de verdad",
         "relleno de la CI" if relleno else "Supabase local" if local else "" if refs else "sin dirección de Supabase")
    ref_prod = os.environ.get("SUPABASE_REF_PRODUCCION", "").strip()
    if ref_prod:
        if produccion:
            fila(ref_prod in refs, "Producción usa la base de producción")
        else:
            fila(ref_prod not in refs, "La dirección de prueba NO usa la base de producción (debe usar testfut)")
    else:
        anotar("notice", "Sin comparar la base",
               "Crea la variable SUPABASE_REF_PRODUCCION en GitHub para comprobar que las direcciones de prueba no usan la base de producción (docs/ci-cd.md).")

    resumen(base, entorno)
    return 1 if ERRORES else 0


def resumen(base: str, entorno: str, protegido: bool = False) -> None:
    texto = [f"### {'❌' if ERRORES else '✅'} Despliegue {entorno}: {base}", ""]
    if protegido:
        texto.append("Protegido por Vercel: no se pudo revisar (falta el secreto `VERCEL_BYPASS`).")
    else:
        texto += ["| | Revisión | Detalle |", "|---|---|---|", *FILAS]
    destino = os.environ.get("GITHUB_STEP_SUMMARY")
    if destino:
        with open(destino, "a", encoding="utf-8") as f:
            f.write("\n".join(texto) + "\n")


if __name__ == "__main__":
    sys.exit(main())
