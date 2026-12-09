# Publicar en producción: el paso a paso

Qué sube: **30 cambios de la rama `jhonell`** (pago completo, código por correo, seguridad,
avisos push, celular con código SMS…), las **migraciones 025 a la 047** en la base de producción
y la **configuración** de Supabase, Gmail y Vercel.

Diagrama editable: [`publicar.drawio`](publicar.drawio) (ábrelo con draw.io). Aquí abajo, el
mismo flujo en Mermaid (GitHub lo dibuja solo).

```mermaid
flowchart TD
    A([Inicio]) --> F0

    subgraph F0["0 · Todo verde en la base de prueba (testfut)"]
      direction TB
      A1["Ejecutar de la 044 a la 047 en testfut"] --> A2["Prueba completa:<br/>N de N bien ✅"]
      A2 --> A3["SMTP de Gmail + plantillas en testfut<br/>y probar los 3 códigos"]
    end

    F0 --> F1
    subgraph F1["1 · Juntar lo de Alonso en jhonell"]
      direction TB
      B1["Traer main a jhonell<br/>(commit f85ebcd de Alonso)"] --> B2["Resolver 8 conflictos"]
      B2 --> B3["tsc · npm test · build ·<br/>localhost con testfut"]
      B3 --> B4["Subir jhonell"]
    end

    F1 --> F2
    subgraph F2["2 · Antes de tocar producción"]
      direction TB
      C1["Respaldo antes-de-migracion<br/>(GitHub Actions, cifrado)"] --> C2["revisar_produccion.sql<br/>(solo lee)"]
      C2 --> C3["Quitar los accesos de Alonso<br/>(GitHub, Supabase, Vercel)"]
    end

    F2 --> F3
    subgraph F3["3 · Base de producción (en orden)"]
      direction TB
      D1["Ejecutar la siguiente migración<br/>025 → 026 → … → 047"] --> D2{"¿Dice Success?"}
      D2 -- "No" --> D3["No cambió nada (va en una transacción):<br/>leer el error y avisar"]
      D3 --> D1
      D2 -- "Sí" --> D4{"¿Era la 047?"}
      D4 -- "No" --> D1
      D4 -- "Sí" --> D5["revisar_produccion.sql:<br/>todas ✅"]
    end

    F3 --> F4
    subgraph F4["4 · Configurar Supabase de producción"]
      direction TB
      E1["SMTP de Gmail · límite de correos ·<br/>código de 10 min · 3 plantillas"] --> E2["URL Configuration:<br/>Site URL y Redirect URLs"]
      E2 --> E3["Clave de avisos push (huella),<br/>ajustes en /admin y SMS (opcional)"]
    end

    F4 --> F5
    subgraph F5["5 · Código a main"]
      direction TB
      G1["Variables en Vercel<br/>(claves de producción)"] --> G2["Pull request jhonell → main"]
      G2 --> G3["Merge → Vercel publica solo"]
    end

    F5 --> F6
    subgraph F6["6 · Revisar en producción"]
      direction TB
      H1["Lista de revisión<br/>(portada, registro, reserva, panel, admin)"] --> H2{"¿Todo bien?"}
    end

    H2 -- "Sí" --> Z([Publicado ✅])
    H2 -- "Falla el código" --> R1["Vercel: volver a la<br/>versión anterior (1 clic)"]
    H2 -- "Se dañaron datos" --> R2["Restaurar el respaldo<br/>del paso 2"]
    R1 --> X["Arreglar en jhonell y<br/>volver al paso 1"]
    R2 --> X
```

---

## Por qué en este orden

1. **Primero testfut, nunca producción para probar.** Todo se prueba en la base de prueba.
   `flujo_completo.sql` **no se corre en producción** (crea cuentas de prueba).
2. **Lo de Alonso se juntó en `jhonell`, no en `main`.** Alonso subió un cambio directo a `main`
   el 30-nov (mapa, sonidos, pagos, README) que chocaba con lo nuestro en 8 archivos. Se
   resolvió en `jhonell` para probarlo antes; en `main` habría ido directo a producción sin probar.
3. **La base va antes que el código.** El código nuevo lee columnas que crea la 038
   (`operacion_pago`, `responder_antes`…): con la base vieja, las reservas fallarían.
4. **El código va justo después de la base.** Desde la 034 y la 039, `reservas` y `canchas` ya
   no se leen con `*`: si producción tuviera la app vieja publicada, algunas páginas fallarían
   hasta subir el código nuevo. Por eso los pasos 3, 4 y 5 se hacen **seguidos, el mismo día, en
   una hora con poco uso** (1 a 2 horas en total). Si la app todavía no está publicada para el
   público, no hay apuro.
5. **Cada migración es una transacción.** Si una falla, no cambia nada: se lee el error, se
   arregla y se vuelve a correr esa misma. Nunca se salta una.

---

## Paso 0 · Todo verde en la base de prueba (testfut)

- [x] Ejecutar `supabase/migraciones/039_seguridad_datos_pago.sql` en testfut.
- [x] Correr `supabase/pruebas/flujo_completo.sql` en testfut: debe decir **RESULTADO: N de N
      pruebas bien ✅** (sale en rojo a propósito). Dio **185 de 185** el 3-dic-2026.
- [x] Ejecutar `040_celular_con_sms.sql`, `041_vista_cuentas.sql` y `042_actividad_admin.sql` en
      testfut y volver a correr la prueba completa: **218 de 218** el 3-dic-2026.
- [x] Ejecutar `043_buscan_jugador.sql` en testfut (3-dic-2026).
- [x] Ejecutar `044_sanciones.sql` en testfut (9-dic-2026).
- [x] Ejecutar `045_qr_de_pago.sql` en testfut (9-dic-2026).
- [x] Ejecutar `046_confirmar_clave.sql` en testfut, 9-dic-2026 (sin ella, la ventana «Confirma con tu
      contraseña» de la app nueva no funciona).
- [ ] Ejecutar `047_cambios_pago_por_revisar.sql` en testfut (cambios de medios de pago «por revisar»
      en el admin).
- [ ] Volver a correr la prueba completa con las secciones 14 («Falta un jugador»), 15
      (sanciones), 16 (QR de pago) 17 («Confirma con tu contraseña») y 18 (cambios de pago por revisar): debe dar **363 de 363**.
- [ ] En localhost, con un dueño de prueba: subir una captura del QR de Yape en *Medios de pago*
      (pide la contraseña y, al escribirla, lo sube), aprobarlo en `/admin` → *QR de pago* y verlo como jugador al pagar
      (desaparece a los 10 minutos).
- [ ] Crear la cuenta admin de prueba (`supabase/privado/crear_admin_prueba.sql`, **solo testfut**) y
      revisar en localhost `/admin`: el **Resumen**, **Actividad**, **Cuentas** y **Sanciones**.
- [ ] (Opcional) Probar el código SMS gratis con números de prueba (`docs/sms.md`).
- [x] Configurar el correo con Gmail en testfut (`docs/correo.md`) y probar en localhost:
      crear cuenta, "Olvidé mi contraseña" y entrar desde otro navegador, **escribiendo el código**.

## Paso 1 · Juntar lo de Alonso en `jhonell` ✅

Alonso ya no está en el proyecto. Su cambio del 30-nov (`f85ebcd`) se juntó en `jhonell` el
4-dic-2026, sin tocar `main` ni la rama `Alonso`:

- [x] Traer `main` a `jhonell` (`git merge origin/main`): 8 archivos en conflicto.
- [x] Se conservó lo suyo: el mapa interactivo (botón Lista / Mapa), las métricas del panel de
      ingresos (ticket promedio, hora más pedida, tasa de éxito), el contador «N con aviso» en
      *Por confirmar*, el sonido en `src/lib/audio.ts`, los datos del responsable en
      `src/lib/empresa.ts`, sus pruebas (`tests/negocio.test.ts`), el arreglo de `useEnVivo` y
      los nombres de tablas en `datos_de_ejemplo.sql`. Su introducción del README va arriba.
- [x] Donde chocaba, quedó lo nuestro: el pago de la 038 en `PagoReserva.tsx` (el número de
      operación y el aviso al dueño ya los guarda la base), sin el botón de WhatsApp antes de
      confirmar (desde la 034 el celular se ve recién al confirmar), los términos y la privacidad
      al día hasta la 044 (ahora con los datos de `EMPRESA`) y el script `test` de `package.json`.
- [x] `npx tsc --noEmit`, `npm test` (58 de 58) y build con testfut.
- [x] Contra la base testfut: la consulta de la portada (con ubicación y precios), la del panel
      de ingresos (`monto`, `inicio`, `estado`) y las tablas de `datos_de_ejemplo.sql`
      (`usuarios`, `tarifas_horarias`) responden bien. En localhost: botón Lista / Mapa,
      términos y privacidad, sin errores en la consola.
- [x] Subir `jhonell`.
- [ ] Ver el panel del dueño (ingresos y «N con aviso»): necesita entrar con un dueño de prueba.
      (El mapa de la portada, botón Lista / Mapa, se quitó el 9-dic-2026; el mapa de cada cancha
      y el del asistente del dueño siguen.)

## Paso 2 · Antes de tocar producción

- [ ] **Respaldo** (`docs/respaldos.md`; la primera vez, el `README.md` del repositorio privado
      `easyfut-respaldos`): GitHub → `easyfut-respaldos` → *Actions* → *Respaldo de la base* →
      *Run workflow* → `antes-de-migracion`. Espera el ✅ y el release nuevo. Si falla, no sigas.
- [ ] Correr `supabase/pruebas/revisar_produccion.sql` en producción (solo lee). Debe mostrar
      ⏳ desde la 025. Si alguna ya sale ✅, empieza por la primera ⏳.
- [ ] **Quitar los accesos de Alonso**, ya que no está en el proyecto: GitHub (`easyfut` → *Settings →
      Collaborators*), Supabase de producción y testfut (*Organization → Members*) y Vercel (*Team →
      Members*). Si tuvo la clave de la base o claves secretas, cámbialas.

## Paso 3 · Base de producción

- [ ] En Supabase de **producción** → SQL Editor, una por una y **en orden**:
      025, 026, 027, 028, 029, 030, 031, 032, 033, 034, 035, 036, 037, 038, 039, 040, 041, 042, 043, 044, 045, 046, 047
      (no la 007, que está en pausa, ni la 022, que ya se deshizo).
- [ ] Cada una debe decir **Success**. Si una falla: no cambió nada; copia el error y me avisas.
- [ ] Al final, `revisar_produccion.sql`: **todas ✅**.

## Paso 4 · Configurar Supabase de producción

- [ ] **Correo** (`docs/correo.md`): SMTP de Gmail, límite de correos por hora, *Email OTP
      Expiration* = 600 y las 3 plantillas con sus asuntos.
- [ ] **Authentication → URL Configuration**:
  - *Site URL*: `https://TU-DOMINIO` (la dirección pública de la app).
  - *Redirect URLs*: `https://TU-DOMINIO/**` (los botones de los correos vuelven a `/auth/confirmar`).
- [ ] **Avisos push** (si los vas a usar):
  1. Genera claves nuevas para producción: `npx web-push generate-vapid-keys`.
  2. Crea una `PUSH_CLAVE` larga al azar y guarda su huella en la base de producción:
     ```sql
     insert into secretos_easyfut (clave, huella)
     values ('avisos_push', encode(extensions.digest('PEGA_AQUI_LA_PUSH_CLAVE', 'sha256'), 'hex'))
     on conflict (clave) do update set huella = excluded.huella;
     ```
     (no guardes esta consulta con la clave en ningún archivo).
- [ ] **SMS** (opcional, `docs/sms.md`): el interruptor de /admin → Rentadores empieza apagado y
      la app funciona igual. Para encenderlo, antes configura Twilio en *Phone* (sin números de prueba).
- [ ] **En `/admin`** (con tu cuenta de administrador): Yape y cuenta BCP de EasyFut, paquetes de
      créditos, límites de recarga automática y, si usas el script del banco, *Generar clave*
      (`docs/avisos-banco.md`).

## Paso 5 · Código a `main`

- [ ] **Vercel → Settings → Environment Variables** (Production), con los valores de producción:
  `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` (la publicable), 
  `NEXT_PUBLIC_VERIFICACION_AUTOMATICA` = `0`, `NEXT_PUBLIC_VAPID_PUBLIC_KEY`,
  `VAPID_PRIVATE_KEY`, `VAPID_CONTACTO`, `PUSH_CLAVE`. Para la privacidad (opcional hasta
  tenerlo): `NEXT_PUBLIC_EMPRESA_REGISTRO_ANPD`, el código del banco de datos en la ANPD.
  Nunca la clave secreta de Supabase.
- [ ] Pull request **`jhonell` → `main`** en GitHub. Revisar que solo traiga lo esperado.
- [ ] La CI y el CD en verde (`docs/ci-cd.md`): **Tipos, pruebas y build**, **Base de datos**,
      **App completa (navegador)** y **Migraciones ejecutadas antes del merge**. Esta última pide marcar en la descripción
      `[x] Ya ejecuté las migraciones nuevas en producción` (las del paso 3).
- [ ] Merge. Vercel publica solo en 1 o 2 minutos.

## Paso 6 · Revisar en producción

- [ ] La portada y la página de una cancha cargan; la cancha muestra sus formas de pago.
- [ ] Los números de pago no se ven por la API: abre
      `https://TU-PROYECTO.supabase.co/rest/v1/canchas?select=medios_pago&apikey=TU_CLAVE_PUBLICABLE`:
      debe decir *permission denied*.
- [ ] Crear una cuenta con un correo nuevo: llega el **código** y entra.
- [ ] "Olvidé mi contraseña": código y contraseña nueva.
- [ ] Entrar desde otro navegador: pide el código de dispositivo nuevo.
- [ ] Como dueño: el panel abre, la cancha muestra sus medios de pago para editar.
- [ ] Una reserva de prueba de punta a punta (reservar → "Ya pagué" → el dueño confirma) y
      cancelarla después.
- [ ] `/admin` abre y las pestañas cargan; arriba sale el **Resumen**, en **Cuentas** las cuentas
      con su tipo y en **Actividad** lo que pasó hoy.
- [ ] No hay cuentas de prueba en producción: `select correo from vistas.cuentas where nombre ilike '%prueba%';`
      debe salir vacío (la admin de prueba con clave 12345 es solo de testfut).
- [ ] Si encendiste el SMS: un jugador nuevo verifica su celular con el código y reserva.
- [ ] Vercel → Logs sin errores rojos.

## Si algo sale mal

| Qué pasó | Qué hacer |
|---|---|
| Una migración da error | No cambió nada. Copia el error y me avisas; se arregla y se vuelve a correr esa misma |
| La app publicada falla | Vercel → Deployments → la versión anterior → **Promote to Production** (1 clic). Luego se arregla en `jhonell` |
| Se dañaron datos | Restaurar el respaldo del paso 2 (lo decides tú; borra lo que pasó después). Cómo: `docs/respaldos.md` |
| No llegan los correos | Supabase → Authentication → Logs: casi siempre es la contraseña de aplicación o el puerto |
