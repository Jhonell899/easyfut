# CI/CD de EasyFut: qué se revisa solo y qué haces tú

- **CI (integración continua):** cada vez que subes código, GitHub lo revisa solo: tipos,
  pruebas, la base de datos desde cero y **la app completa en un navegador de verdad**. Si algo
  falla, se marca en rojo y no puede llegar a producción.
- **CD (despliegue continuo):** Vercel publica solo (una dirección de prueba por cada subida y
  producción al hacer merge a `main`) y GitHub **revisa cada despliegue** como un visitante. La
  base de producción **no** se toca sola: tú ejecutas las migraciones, en orden, **antes** del merge.

Diagrama editable: [`ci-cd.drawio`](ci-cd.drawio) (ábrelo con draw.io), con una página **CI** y
otra **CD**. Aquí abajo, el resumen en Mermaid (GitHub lo dibuja solo).

### CI · en cada subida

```mermaid
flowchart LR
    A["Subo a jhonell<br/>(o pull request,<br/>o Dependabot)"] --> B["Tipos, pruebas y build"]
    A --> C["Base de datos<br/>Supabase vacío + 001→045<br/>+ flujo_completo.sql"]
    A --> D["App completa (navegador)<br/>Supabase vacío + la app<br/>+ recorrido en Chromium"]
    B & C & D --> E{"¿Las 3 en verde?"}
    E -- "No" --> X["Rojo: Annotations,<br/>resumen y capturas"] --> A
    E -- "Sí" --> L["Lista para el CD"]
```

### CD · publicar

```mermaid
flowchart TD
    P["Vercel · dirección de prueba<br/>(Preview, con testfut)"] --> RP["CD · Revisar el despliegue"]
    RP --> T["Tú · migración nueva en testfut<br/>y prueba en el celular"]
    T --> PR["Pull request jhonell → main"]
    PR --> CI["CI otra vez (3 jobs)"]
    PR --> M{"CD · ¿Trae migraciones?"}
    M -- "Sí" --> MP["Tú · ejecutarlas en producción<br/>y marcar la casilla"]
    M -- "No" --> R
    MP --> R{"¿Las 4 revisiones<br/>en verde?"}
    CI --> R
    R -- "Sí" --> G["Merge → Vercel publica main"]
    G --> RD["CD · Revisar el despliegue<br/>(producción)"]
    RD --> V["Tú · revisar en producción<br/>(docs/publicar.md, paso 6)"]
```

---

## 1. CI: lo que revisa GitHub en cada subida

Workflow **CI** (`.github/workflows/ci.yml`, scripts en `scripts/ci/` y la prueba del navegador en
`e2e/`). Corre en cada subida a `jhonell` o `main`, en cada pull request y a mano (*Actions → CI →
Run workflow*). En un repositorio público, GitHub Actions es gratis. Ninguno de los 3 usa claves de
testfut ni de producción: **nunca los tocan**.

| Revisión (así sale en GitHub) | Qué hace | Tiempo |
|---|---|---|
| **Tipos, pruebas y build** | `tsc`, `npm test` y `next build` (con claves de relleno) | ~2 min |
| **Base de datos** | Levanta un **Supabase vacío dentro de GitHub** (Docker), revisa que cada migración tenga su copia idéntica en `supabase/migrations`, ejecuta **todas las migraciones de la 001 a la última** como en el SQL Editor, corre `revisar_produccion.sql` (todas ✅) y `flujo_completo.sql` (debe dar **N de N**) | ~6–10 min |
| **App completa (navegador)** | Otro Supabase vacío **con Mailpit** (un buzón de prueba que recibe los códigos del correo), todas las migraciones, un dueño, un admin y la «Cancha E2E» con claves al azar, la app **compilada contra ese Supabase** y un recorrido en **Chromium** como una persona (tabla de abajo) | ~12–18 min |

### El recorrido en el navegador (`e2e/app-completa.spec.ts`)

| Paso | Qué hace y qué comprueba |
|---|---|
| 1 · Visitante | Portada con la cancha, página de la cancha **sin el Yape del dueño**, sin cuenta no reserva, términos y privacidad, `/panel` y `/admin` mandan a ingresar, una página que no existe da 404 |
| 2 · API pública | Sin sesión: ni cuentas, ni el Yape (`medios_pago`), ni reservas, ni QR, y las funciones de admin y de dueño se rechazan |
| 3 · Jugador crea su cuenta | Registro → **código del correo** (un código falso no entra; el de Mailpit sí) |
| 4 · Reserva y avisa su pago | Yape, mañana, la primera hora libre → ve el número y el tiempo → «Ya pagué» con n.° de operación |
| 5 · Dueño confirma | Entra desde un **dispositivo nuevo** (pide el código del correo) → «Sí me llegó» → el jugador ve «¡Listo! El dueño confirmó tu pago» y la reserva en *Mis reservas* |
| 6 · Dueño sube su QR | Un QR que abre una página **se rechaza**; el QR de cobro (EMVCo) queda «En revisión por EasyFut» y se guarda |
| 7 · Admin aprueba el QR | Dispositivo nuevo con código → «1 QR de pago por aprobar» → Aprobar |
| 8 · Jugador ve el QR | En una reserva nueva: «Ver QR para pagar» muestra la imagen |

**Dependabot** (`.github/dependabot.yml`): cada lunes abre un pull request **a `jhonell`** con
los cambios menores de las dependencias, todos juntos; la CI los revisa como cualquier otro. Los
saltos grandes (Next 16, TypeScript 7, web-push 4) se deciden a mano. Empieza a funcionar cuando
el archivo llega a `main`.

### Cómo leer un error

GitHub → pestaña **Actions** → **CI** → la corrida en rojo. Arriba, en **Annotations**, sale el
error con su archivo (si es del navegador: la pantalla de cada persona cuando falló). Abajo, el
**resumen**: migraciones ejecutadas, resultado de la prueba completa y los 8 pasos del navegador
con ✅ o ❌. Si falló el navegador, en **Artifacts → app-completa** están las capturas, el video y
la traza paso a paso (ábrela en [trace.playwright.dev](https://trace.playwright.dev)).

| Error | Qué significa | Qué hacer |
|---|---|---|
| *Falta la copia* / *Copia distinta* | La migración de `supabase/migraciones` no está igual en `supabase/migrations` | Copiarla idéntica |
| *Falló la migración NNN* | Esa migración no corre sobre una base vacía con las anteriores | Arreglarla (en testfut tampoco correría limpia) |
| *Pieza que no aparece* / *Falta la NNN* | `revisar_produccion.sql` no reconoce la migración | Agregar su línea |
| *Prueba que falló* | Una prueba de `flujo_completo.sql` dio ✗ | Leer el detalle: es lo mismo que verías en testfut |
| *N · … pantalla de jugador/dueño/admin* | Un paso del navegador no encontró lo que esperaba | Mirar la pantalla en Annotations y las capturas: o cambió la app (actualizar `e2e/`) o se rompió algo |
| *app-completa.sh …* | Falló la preparación (Supabase, datos de prueba) | El mensaje dice el comando y la línea |

---

## 2. CD: publicar

| Revisión (así sale en GitHub) | Workflow | Cuándo | Qué hace |
|---|---|---|---|
| **El despliegue responde bien** | `CD · Revisar el despliegue` (`cd-despliegue.yml`) | Cada vez que Vercel termina de publicar (prueba o producción); también a mano con una dirección | Como un visitante, sin claves: portada, legales, ingresar y registro responden; una página que no existe da 404; `/panel` y `/admin` mandan a ingresar; cabeceras de seguridad; **ninguna clave secreta** en el HTML ni en el JavaScript (ni `service_role`, ni `sb_secret_`, ni llaves privadas); conectada a un Supabase de verdad (no al de relleno ni a uno local) y, si configuras la variable, que la prueba **no** use la base de producción (`scripts/cd/revisar-despliegue.py`) |
| **Migraciones ejecutadas antes del merge** | `CD · Migraciones en producción` (`cd-migraciones.yml`) | Pull requests a `main` | Si el cambio trae migraciones nuevas, falla hasta que marques en la descripción **`[x] Ya ejecuté las migraciones nuevas en producción`** |

- **Código:** Vercel publica `main` solo (*Production*). Cada subida a `jhonell` o pull request
  tiene su **dirección de prueba** (*Preview*), conectada a **testfut**.
- **Base de datos:** a mano, por ti, en orden y **antes** del merge (`docs/publicar.md`, paso 3).
  Así lo pide la regla de siempre: la base va antes que el código.
- **¿Por qué la base de producción no se actualiza sola?** Para eso GitHub necesitaría la clave de
  la base de producción, y este repositorio es público. Además, cada migración se ejecuta una sola
  vez y algunas cambian datos: preferimos que una persona la lance y lea el resultado. La CI ya
  comprueba antes que todas corren limpias desde cero y que la app funciona con ellas.
- **Si Vercel protege las direcciones de prueba** (*Deployment Protection*), la revisión del
  despliegue lo avisa y no falla; para que las revise, crea el secreto `VERCEL_BYPASS` (sección 3).
- **La revisión del despliegue arranca cuando Vercel avisa a GitHub** que terminó. Esos avisos se
  ven en la portada del repositorio, a la derecha, en *Deployments*. Si ahí no sale nada, Vercel
  no está conectado a este repositorio (sección 3, *Vercel → Settings → Git*) y la revisión no
  corre sola. El botón *Run workflow* para lanzarla a mano aparece cuando el workflow ya está en
  `main` (GitHub solo lo muestra para los workflows de la rama principal).

---

## 3. Lo que configuras tú una sola vez

Son ajustes de tus cuentas: los haces tú. Marca cada uno al terminar.

- [ ] **Proteger `main`** (GitHub → *Settings → Rules → Rulesets → New branch ruleset*):
  - *Ruleset name*: `Proteger main` · *Enforcement*: **Active** · *Target branches*: **Include default branch**.
  - Marca **Restrict deletions** y **Block force pushes**.
  - Marca **Require a pull request before merging** (*Required approvals*: 0, porque trabajas solo).
  - Marca **Require status checks to pass** → *Add checks*: **Tipos, pruebas y build**,
    **Base de datos**, **App completa (navegador)** y **Migraciones ejecutadas antes del merge**
    (salen en la lista después de que corrieron una vez).
  - *Bypass list*: vacía. Así nadie (ni tú por error) sube directo a producción.
- [ ] **Seguridad del código** (GitHub → *Settings → Advanced Security*, o *Code security*): activa
  **Dependabot alerts**, **Dependabot security updates**, **Secret scanning** y **Push protection**
  (frena una subida si trae una clave).
- [ ] **Revisión de los despliegues** (opcional, GitHub → *Settings → Secrets and variables →
  Actions*). Sin esto igual funciona; con esto revisa más:
  - Variable **`URL_PRODUCCION`**: tu dominio de producción (`https://…`). Vercel avisa con su
    dirección interna, que suele estar protegida; con la variable se revisa el dominio público.
  - Variable **`SUPABASE_REF_PRODUCCION`**: el identificador de tu proyecto de producción (lo que
    va antes de `.supabase.co`). Con él se comprueba que producción use esa base y que las
    direcciones de prueba **no** la usen.
  - Secreto **`VERCEL_BYPASS`**: si las direcciones de prueba piden iniciar sesión, en Vercel →
    *Settings → Deployment Protection → Protection Bypass for Automation* genera uno y pégalo aquí.
- [ ] **Vercel → Settings → Environment Variables**: en **Preview** pon los valores de **testfut**
  (`NEXT_PUBLIC_SUPABASE_URL` y `NEXT_PUBLIC_SUPABASE_ANON_KEY`; si pruebas avisos push, también
  `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_CONTACTO` y `PUSH_CLAVE` de prueba).
  En **Production**, los de producción (`docs/publicar.md`, paso 5). Nunca los mismos en los dos.
- [ ] **Vercel → Settings → Git**: *Connected Git Repository* = este repositorio y *Production
  Branch* = `main`. Comprueba que en GitHub, en la portada del repositorio, salga *Deployments*
  después de una subida: sin eso no corre la revisión de cada despliegue.
- [ ] **Supabase → GitHub integration** (en producción **y** en testfut: *Project Settings →
  Integrations → GitHub*). Alonso la conectó el 18-nov para usar `supabase/migrations`. Si está
  conectada con **Deploy to production** encendido, al hacer merge a `main` Supabase intentaría
  ejecutar solo las migraciones de esa carpeta en esa base, sin tu revisión y sobre una base
  donde ya se ejecutaron a mano. **Apágalo** (o desconecta la integración): las migraciones las
  ejecutas tú.
- [ ] **Accesos de Alonso**: quítalos de GitHub, Supabase y Vercel (`docs/publicar.md`, paso 2).

---

## 4. Agregar una migración nueva (checklist)

1. `supabase/migraciones/NNN_nombre.sql` (en una transacción) y su **copia idéntica** en
   `supabase/migrations/NNN_nombre.sql`.
2. Una línea en `supabase/pruebas/revisar_produccion.sql` con una pieza que la migración crea.
3. En `supabase/pruebas/flujo_completo.sql`: el aviso `FALTA LA MIGRACIÓN NNN` y su sección de pruebas.
4. Su fila en `docs/migraciones.md` (⏳ Pendiente).
5. Si cambia lo que ve una persona (botones, textos, pasos), revisar que `e2e/app-completa.spec.ts`
   siga el camino nuevo.
6. Subir a `jhonell` → **CI en verde** (la base desechable y el navegador ya la probaron desde cero).
7. Ejecutarla en **testfut**, correr `flujo_completo.sql` y probar en la dirección de prueba.
8. Pull request a `main` → ejecutarla en **producción** → marcar la casilla → merge.
