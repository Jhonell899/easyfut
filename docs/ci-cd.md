# CI/CD de EasyFut: qué se revisa solo y qué haces tú

- **CI (integración continua):** cada vez que subes código, GitHub lo revisa solo. Si algo falla,
  se marca en rojo y no debería llegar a producción.
- **CD (despliegue continuo):** cuando un cambio llega a `main`, Vercel lo publica solo. La base
  de producción **no** se toca sola: tú ejecutas las migraciones, en orden, **antes** del merge.

Diagrama editable con todo el flujo: [`ci-cd.drawio`](ci-cd.drawio) (ábrelo con draw.io). Aquí abajo,
el resumen en Mermaid (GitHub lo dibuja solo).

```mermaid
flowchart TD
    A["Subo a jhonell"] --> B["CI · Tipos, pruebas y build"]
    A --> C["CI · Base de datos<br/>Supabase vacío + migraciones 001→última<br/>+ prueba completa"]
    A --> D["Vercel · dirección de prueba<br/>(Preview, con testfut)"]
    B & C --> E{"¿Todo en verde?"}
    E -- "No" --> X["Arreglar en jhonell"] --> A
    E -- "Sí" --> T["Tú · migración nueva en testfut<br/>y prueba en el celular (Preview)"]
    T --> P["Pull request jhonell → main"]
    P --> M{"¿Trae migraciones?"}
    M -- "Sí" --> MP["Tú · ejecutarlas en producción, en orden<br/>y marcar la casilla del pull request"]
    M -- "No" --> R
    MP --> R{"¿CI en verde?<br/>(main protegida)"}
    R -- "Sí" --> G["Merge → Vercel publica solo"]
    R -- "No" --> X
    G --> V["Revisar en producción<br/>(docs/publicar.md, paso 6)"]
```

---

## 1. Lo que revisa GitHub en cada subida (CI)

Archivos: `.github/workflows/revisar.yml`, `.github/workflows/migraciones.yml`, `scripts/ci/`.

| Revisión (así sale en GitHub) | Qué hace | Tiempo |
|---|---|---|
| **Tipos, pruebas y build** | `tsc`, `npm test` y `next build` (con claves de relleno) | ~2 min |
| **Base de datos** | Levanta un **Supabase vacío dentro de GitHub** (Docker), revisa que cada migración tenga su copia idéntica en `supabase/migrations`, ejecuta **todas las migraciones de la 001 a la última** como en el SQL Editor, corre `revisar_produccion.sql` (todas ✅) y `flujo_completo.sql` (debe dar **N de N**). No usa ninguna clave: **nunca toca testfut ni producción**. Al terminar la máquina se borra | ~6–10 min |
| **Migraciones ejecutadas antes del merge** | Solo en pull requests a `main`: si el cambio trae migraciones nuevas, falla hasta que marques en la descripción **`[x] Ya ejecuté las migraciones nuevas en producción`** | segundos |

Corre en cada subida a `jhonell` o `main`, en cada pull request y a mano (*Actions → Revisar →
Run workflow*). En un repositorio público, GitHub Actions es gratis.

**Dependabot** (`.github/dependabot.yml`): cada lunes abre un pull request **a `jhonell`** con
los cambios menores de las dependencias, todos juntos; la CI los revisa como cualquier otro. Los
saltos grandes (Next 16, TypeScript 7, web-push 4) se deciden a mano. Empieza a funcionar cuando
el archivo llega a `main`.

### Cómo leer un error

GitHub → pestaña **Actions** → la corrida en rojo. Arriba, en **Annotations**, sale el error con
su archivo; abajo, el **resumen** (migraciones ejecutadas, resultado de la prueba completa y la
lista ✗ de las pruebas que fallaron).

| Error | Qué significa | Qué hacer |
|---|---|---|
| *Falta la copia* / *Copia distinta* | La migración de `supabase/migraciones` no está igual en `supabase/migrations` | Copiarla idéntica |
| *Falló la migración NNN* | Esa migración no corre sobre una base vacía con las anteriores | Arreglarla (en testfut tampoco correría limpia) |
| *Pieza que no aparece* / *Falta la NNN* | `revisar_produccion.sql` no reconoce la migración | Agregar su línea |
| *Prueba que falló* | Una prueba de `flujo_completo.sql` dio ✗ | Leer el detalle: es lo mismo que verías en testfut |
| *Migraciones sin ejecutar en producción* | Pull request a `main` con migraciones nuevas | Ejecutarlas en producción y marcar la casilla |

---

## 2. Publicar (CD)

- **Código:** Vercel publica `main` solo (*Production*). Cada subida a `jhonell` o pull request
  tiene su **dirección de prueba** (*Preview*), conectada a **testfut**.
- **Base de datos:** a mano, por ti, en orden y **antes** del merge (`docs/publicar.md`, paso 3).
  Así lo pide la regla de siempre: la base va antes que el código.
- **¿Por qué la base de producción no se actualiza sola?** Para eso GitHub necesitaría la clave de
  la base de producción, y este repositorio es público. Además, cada migración se ejecuta una sola
  vez y algunas cambian datos: preferimos que una persona la lance y lea el resultado. La CI ya
  comprueba antes que todas corren limpias desde cero.

---

## 3. Lo que configuras tú una sola vez

Son ajustes de tus cuentas: los haces tú. Marca cada uno al terminar.

- [ ] **Proteger `main`** (GitHub → *Settings → Rules → Rulesets → New branch ruleset*):
  - *Ruleset name*: `Proteger main` · *Enforcement*: **Active** · *Target branches*: **Include default branch**.
  - Marca **Restrict deletions** y **Block force pushes**.
  - Marca **Require a pull request before merging** (*Required approvals*: 0, porque trabajas solo).
  - Marca **Require status checks to pass** → *Add checks*: **Tipos, pruebas y build**,
    **Base de datos** y **Migraciones ejecutadas antes del merge** (salen en la lista después de
    que corrieron una vez).
  - *Bypass list*: vacía. Así nadie (ni tú por error) sube directo a producción.
- [ ] **Seguridad del código** (GitHub → *Settings → Advanced Security*, o *Code security*): activa
  **Dependabot alerts**, **Dependabot security updates**, **Secret scanning** y **Push protection**
  (frena una subida si trae una clave).
- [ ] **Vercel → Settings → Environment Variables**: en **Preview** pon los valores de **testfut**
  (`NEXT_PUBLIC_SUPABASE_URL` y `NEXT_PUBLIC_SUPABASE_ANON_KEY`; si pruebas avisos push, también
  `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_CONTACTO` y `PUSH_CLAVE` de prueba).
  En **Production**, los de producción (`docs/publicar.md`, paso 5). Nunca los mismos en los dos.
- [ ] **Vercel → Settings → Git**: *Production Branch* = `main`.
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
5. Subir a `jhonell` → **CI en verde** (la base desechable ya la probó desde cero).
6. Ejecutarla en **testfut**, correr `flujo_completo.sql` y probar en la dirección de prueba.
7. Pull request a `main` → ejecutarla en **producción** → marcar la casilla → merge.
