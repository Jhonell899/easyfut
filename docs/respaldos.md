# 💾 Respaldos de la base de datos

El plan gratis de Supabase **no deja descargar respaldos**. Si se borra algo o se pierde el
proyecto, sin un respaldo propio no hay cómo recuperarlo. Esto es para **los datos** (cuentas,
canchas, reservas, saldo, chats…); el código ya está en GitHub.

Hay **dos copias, en dos lugares distintos**:

| | Dónde | Cuándo | Para qué |
|---|---|---|---|
| **1. Nube (la principal)** | Repositorio **privado** `easyfut-respaldos` en GitHub, **cifrado con AES-256** | Todos los días a las 3:17 a. m., solo, aunque tu PC esté apagada | Si se pierde la PC, el proyecto o la base. Reglas y cómo prepararlo: el `README.md` de ese repositorio |
| **2. Tu PC (la segunda)** | `Documentos\EasyFut-respaldos`, con `scripts/respaldo.ps1` (necesita Docker Desktop) | Cada lunes (tarea de Windows) | Si GitHub falla o pierdes la `CLAVE_CIFRADO`. Reglas abajo |

**Antes de cada migración en producción:** en GitHub, `easyfut-respaldos` → *Actions* →
*Respaldo de la base* → *Run workflow* → `antes-de-migracion`, y espera el ✅ (unos 4 minutos).

## Las reglas de la copia en tu PC

Las de la nube están en el `README.md` de `easyfut-respaldos` (allá se guardan los últimos 14 y cada
respaldo se prueba solo).

| # | Regla | Quién la cumple |
|---|---|---|
| 1 | **Cada lunes** se hace un respaldo de producción. Si la PC estaba apagada, se hace apenas la prendas. | La tarea de Windows (`-Programar`) |
| 2 | Antes de borrar datos a mano, un respaldo con `-Etiqueta antes-de-migracion` (además del de la nube). | Tú |
| 3 | Los respaldos se guardan **fuera del proyecto**, en `Documentos\EasyFut-respaldos`. Nunca en el repositorio público, correo, WhatsApp ni en una nube sin cifrar: tienen correos, celulares y claves cifradas de los clientes. | El script se niega a guardar dentro del proyecto; `.gitignore` ignora `*.dump` |
| 4 | **Cuántos se guardan:** los últimos 8, más el primero de cada mes durante 12 meses, más los de "antes-de-migracion" durante 90 días. El resto se borra. | El script, solo **después** de un respaldo bueno |
| 5 | Un respaldo que salió mal queda marcado **incompleto** y se borra a los 7 días. Nunca se borra uno bueno por culpa de uno malo. | El script |
| 6 | Cada archivo se **vuelve a leer** apenas se guarda y se anota su huella (SHA-256) en `LEEME.txt`. | El script |
| 7 | **Una vez al mes** se prueba que el último respaldo se puede restaurar (`-Probar`). Un respaldo que nunca se probó no cuenta. | Tú (5 minutos) |
| 8 | Si el último respaldo tiene **más de 8 días**, `-Lista` avisa. | El script |
| 9 | La conexión se guarda **cifrada para tu usuario de Windows** (fuera del proyecto) y la clave nunca aparece en la línea de comandos. Producción y prueba no pueden ser el mismo proyecto. | El script |
| 10 | **Datos de producción nunca en testfut.** Restaurar lo decides tú, y nunca encima de la base que funciona. | Tú y yo |

## Preparar (una sola vez)

1. Abre **Docker Desktop** y espera a que diga *Engine running*. La primera vez el script descarga
   la imagen oficial de PostgreSQL (unos 100 MB).
2. Supabase de **producción** → botón **Connect** → **Session pooler** → copia la URI. Se ve así:
   `postgresql://postgres.XXXXXXXX:[YOUR-PASSWORD]@aws-0-....pooler.supabase.com:5432/postgres`.
   Cambia `[YOUR-PASSWORD]` por la clave de la base (sin corchetes). Si no la recuerdas:
   *Project Settings → Database → Reset database password* (usa solo letras y números).
3. En PowerShell, en la carpeta del proyecto:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\respaldo.ps1 -Configurar
```

   Pega la URI (no se ve mientras la pegas), revisa el proyecto que muestra y escribe `PRODUCCION`.
4. Primer respaldo y su prueba:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\respaldo.ps1
```

```powershell
powershell -ExecutionPolicy Bypass -File scripts\respaldo.ps1 -Probar
```

5. Programa el respaldo de cada lunes:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\respaldo.ps1 -Programar
```

Para respaldar también **testfut**, agrega `-Base prueba` a cada comando (incluido `-Configurar`).

## Uso

| Para… | Comando (agrega `-Base prueba` para testfut) |
|---|---|
| Respaldo ahora | `powershell -ExecutionPolicy Bypass -File scripts\respaldo.ps1` |
| Antes de una migración | `powershell -ExecutionPolicy Bypass -File scripts\respaldo.ps1 -Etiqueta antes-de-migracion` |
| Ver los respaldos y cuáles se borrarán | `powershell -ExecutionPolicy Bypass -File scripts\respaldo.ps1 -Lista` |
| Probar el último (una vez al mes) | `powershell -ExecutionPolicy Bypass -File scripts\respaldo.ps1 -Probar` |
| Probar uno en particular | `... -Probar -Ruta "C:\...\EasyFut-respaldos\produccion\2026-12-07_1000_semanal"` |
| Guardar en otra carpeta | agrega `-Carpeta "D:\Respaldos"` (también en `-Programar`) |
| Quitar la tarea del lunes | `Unregister-ScheduledTask -TaskName 'EasyFut respaldo semanal (produccion)'` |

La tarea del lunes abre Docker Desktop si está cerrado y anota todo en
`EasyFut-respaldos\produccion\respaldo.log`.

## Qué guarda y qué no

Cada respaldo es una carpeta `AAAA-MM-DD_HHMM_etiqueta` con:

| Archivo | Qué tiene |
|---|---|
| `app.dump` | Todas las tablas y datos de EasyFut (esquemas `public` y `vistas`): usuarios, canchas, reservas, saldo, chats, reportes… |
| `cuentas.dump` | Las cuentas de Supabase Auth (`auth.users` y `auth.identities`), con las contraseñas ya cifradas |
| `archivos.dump` | La **lista** de fotos subidas (`storage`), no las fotos |
| `LEEME.txt` | Fecha, proyecto, versión de Postgres, cuántas filas había, tamaño y huella de cada archivo |
| `prueba-restauracion.txt` | Aparece después de `-Probar`: si sirvió y cuántas filas se restauraron |

**No guarda** (anótalo en tu gestor de contraseñas, no en el proyecto):
- Las **fotos** de las canchas: si se pierde el proyecto, los dueños las vuelven a subir.
- La configuración de **Authentication**: SMTP, plantillas, *Site URL*, *Redirect URLs* (`docs/correo.md`).
- Las **claves**: las de Vercel, las de avisos push y la `PUSH_CLAVE`.
- La estructura de la base se rehace con las **migraciones** del repositorio (por eso están en orden).

## Si hay que restaurar

> Avísame antes de empezar: lo hacemos juntos, paso a paso. Primero un respaldo de lo que hay
> ahora (aunque esté dañado), y nunca se restaura encima de la base que está funcionando.

**Se borraron o dañaron algunos datos** (unas reservas, un saldo): no se restaura todo. Con
`-Probar -Ruta <el respaldo de antes del problema>` se ve que está bien; luego lo cargo en una base
temporal de tu PC, buscamos las filas que faltan y te preparo el SQL para devolver solo esas.

**De dónde sale el respaldo:** de la nube, baja los `.gpg` y el `LEEME.txt` del release a una carpeta
fuera del proyecto y descífralos con
`powershell -ExecutionPolicy Bypass -File scripts\respaldo.ps1 -Descifrar -Ruta "<esa carpeta>"`
(pide la `CLAVE_CIFRADO`; compara cada archivo con su huella). De tu PC, ya están listos.

**Se perdió el proyecto** (borrado, bloqueado, sin acceso):

1. Crea un proyecto **nuevo** en Supabase (misma región). Nunca testfut.
2. SQL Editor: corre las migraciones **en orden**, de la 001 a la última que tenía producción el
   día del respaldo (sin la 007 ni la 022), igual que en `docs/publicar.md`. Así vuelven la
   estructura, los permisos, las reglas de seguridad y los disparadores de las cuentas.
3. SQL Editor: vacía lo que las migraciones cargaron de ejemplo:

```sql
do $$ declare t record; begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('truncate table public.%I cascade', t.tablename);
  end loop;
end $$;
```

4. Convierte el respaldo a SQL (solo datos) y cárgalo en el proyecto nuevo, en una sola transacción
   y sin disparar los disparadores (las filas ya pasaron por ellos cuando se crearon):

```powershell
$r = 'C:\Users\TU_USUARIO\Documents\EasyFut-respaldos\produccion\2026-12-07_1000_semanal'
docker run --rm -v "${r}:/respaldo" postgres:17-alpine sh -c 'pg_restore --data-only -f /respaldo/cuentas.sql /respaldo/cuentas.dump && pg_restore --data-only -f /respaldo/datos.sql /respaldo/app.dump'
$env:PGPASSWORD = Read-Host 'Clave de la base NUEVA'
docker run --rm -e PGPASSWORD -e PGHOST=aws-0-XX.pooler.supabase.com -e PGPORT=5432 -e PGUSER=postgres.NUEVO_PROYECTO -e PGDATABASE=postgres -e PGSSLMODE=require -v "${r}:/respaldo:ro" postgres:17-alpine psql -v ON_ERROR_STOP=1 --single-transaction -c 'set session_replication_role = replica' -f /respaldo/cuentas.sql -f /respaldo/datos.sql
Remove-Item Env:PGPASSWORD
```

   Si algo falla, no se carga nada (una sola transacción). Borra `cuentas.sql` y `datos.sql`
   al terminar: son los mismos datos sin comprimir.
5. Configura Authentication como en `docs/publicar.md` paso 4 y cambia en Vercel las variables
   `NEXT_PUBLIC_SUPABASE_URL` y `NEXT_PUBLIC_SUPABASE_ANON_KEY` por las del proyecto nuevo.
6. Revisa como en `docs/publicar.md` paso 6. Los clientes entran con su misma contraseña.

## Si algo falla

| Mensaje | Qué hacer |
|---|---|
| *Docker Desktop está cerrado* | Ábrelo, espera *Engine running* y vuelve a correr el comando |
| *Falta la conexión de 'produccion'* | Corre `-Configurar` (paso 3 de Preparar) |
| *Transaction pooler (puerto 6543)* o *conexión directa* | Copia la URI de **Session pooler** |
| *password authentication failed* | La clave no es esa: reiníciala en Supabase y corre `-Configurar` de nuevo |
| *No se pudo leer la base* | Revisa tu internet; si sigue, copia el error y me avisas |
| `-Probar` dice que **no sirve** | Haz un respaldo nuevo y vuelve a probar; si se repite, me avisas |
| `-Lista` avisa que el último tiene más de 8 días | La tarea del lunes no corrió: mira `respaldo.log` y haz uno a mano |

`-Probar` muestra "avisos al restaurar": son normales (piezas propias de Supabase que la base
temporal no tiene). Lo que cuenta es que las filas coincidan.
