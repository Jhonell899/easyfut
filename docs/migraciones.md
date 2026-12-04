# 🗄️ Migraciones de la base de datos

Se ejecutan **una sola vez, en orden**, en *Supabase → SQL Editor → New query → pegar todo → Run*.
Cuando ejecutes una, cambia su estado aquí (⏳ → ✅) y haz commit.

| # | Archivo | Qué hace | Estado |
|---|---|---|---|
| 001 | `001_esquema_inicial.sql` | Tablas base: perfiles, canchas, horarios (franjas), reservas; reglas de seguridad | ✅ Ejecutada |
| — | `../datos_de_ejemplo.sql` | 3 canchas de prueba (Olivos Arena, La Losa de Chosica, San Borja FC) | ✅ Ejecutada · borrar antes de lanzar |
| 002 | `002_roles_y_login.sql` | Cuentas de rentador y comprador; modalidades Fútbol 7/9/11 | ✅ Ejecutada |
| 003 | `003_cuentas_no_verificadas.sql` | Borra cuentas que nunca verificaron su correo | ✅ Ejecutada |
| 004 | `004_panel_rentador.sql` | Publicar canchas, guardar horarios, fotos (Storage) | ✅ Ejecutada |
| 005 | `005_celular_verificado.sql` | Celular verificado para publicar; contacto público del dueño | ✅ Ejecutada |
| 006 | `006_pagos.sql` | Yape / Plin / transferencia, "Ya pagué", vencimiento (hoy 10 min, ver 010), avisos en vivo | ✅ Ejecutada |
| 007 | `pausadas/007_codigo_por_whatsapp.sql` | Código por WhatsApp con Meta (de pago) | ⏸️ **No ejecutar** (en pausa) |
| 008 | `008_administrador.sql` | Cuenta de administrador y página /admin (pon tu correo antes de ejecutarla) | ✅ Ejecutada |
| 009 | `009_reservas_falsas.sql` | Límites contra reservas falsas, historial y bloqueo de clientes | ✅ Ejecutada |
| 010 | `010_seguridad.sql` | Cierra el hueco de "Ya pagué", 10 minutos para pagar, horarios "En espera", pagos falsos | ✅ Ejecutada |
| 011 | `011_encargados.sql` | Encargados: ven la agenda y confirman pagos en las canchas del dueño | ✅ Ejecutada |
| 012 | `012_admin_canchas.sql` | El administrador ve y gestiona todas las canchas, horarios, fotos y reservas | ✅ Ejecutada |
| 013 | `013_mejoras.sql` | El cliente cancela su reserva sin pagar, tope de 30 días, tope de cancelaciones, el encargado no cambia montos | ✅ Ejecutada |
| 014 | `014_nombre_dueno.sql` | El nombre del dueño se muestra siempre en la página de su cancha | ✅ Ejecutada |
| 015 | `015_proteccion_pagos.sql` | Medios de pago: contraseña reciente para cambiarlos, historial de cambios y aviso al cliente | ✅ Ejecutada |
| 016 | `016_politica_cancelacion.sql` | Política de cancelación por cancha (Flexible, Moderada, Estricta) | ✅ Ejecutada |
| 017 | `017_libres_resenas_confianza.sql` | Buscar "libre a tal hora", reseñas verificadas, confianza de cada cancha | ✅ Ejecutada |
| 018 | `018_dispositivos.sql` | Dos pasos por dispositivo: token único (solo se guarda su huella), IP y navegador registrados, límites de escritura e intentos | ✅ Ejecutada |
| 019 | `019_nombres_claros.sql` | Nombres claros (perfiles→usuarios, franjas→tarifas_horarias, bloqueos_clientes→clientes_bloqueados, cambios_pagos→historial_medios_pago, registro_accesos→historial_accesos), descripción en cada tabla y columna, y reservar exige cuenta. Va en una transacción: si falla no cambia nada; no se ejecuta dos veces | ✅ Ejecutada |
| 020 | `020_sin_encargados.sql` | Quita los encargados: cada cancha se maneja solo con la cuenta del dueño. Borra la tabla `encargados`, sus reglas de acceso y sus funciones. Va en una transacción | ✅ Ejecutada |
| 021 | `021_saldo_reservas.sql` | Saldo de reservas: S/ 1 por reserva confirmada, regalo de bienvenida (S/ 5), recargas por Yape o transferencia BCP desde S/ 1 que aprueba el admin, cuenta BCP en `ajustes_easyfut`, promociones de bono que activa el admin, Yape de EasyFut en `ajustes_easyfut`. Sin saldo, la cancha no recibe reservas. Va en una transacción | ✅ Ejecutada |
| — | `deshacer/deshacer_022_recargas_automaticas.sql` | La 022 (recargas que se confirman solas) se ejecutó por error y se deshace con este script. La 022 está guardada en la rama `mejora/recargas-automaticas` para probarla | ✅ Ejecutada |
| 023 | `023_chat_reservas.sql` | Chat dueño–jugador: uno por pareja con su propio id; se abre solo cuando el dueño confirma el pago desde la app; el cliente de una reserva solo lo pone la app; se puede reportar y el admin lee solo los chats reportados y puede cerrarlos. Además, para reservar la cuenta debe tener un celular vinculado y la reserva usa ese número. Va en una transacción | ✅ Ejecutada |
| 024 | `024_cuentas_borradas.sql` | Una cuenta borrada ya no puede entrar: borrar a alguien de `usuarios` borra también su cuenta de acceso (`auth.users`), las cuentas que ya no tienen datos se borran al intentar entrar (su correo queda libre), y el login puede saber si un correo tiene cuenta para decir "No tienes cuenta, ¿quieres crear una?" (máximo 20 consultas cada 10 minutos por conexión). Va en una transacción | ✅ Ejecutada |
| 025 | `025_aprobar_con_enlace.sql` | Un toque en el enlace del correo **desde cualquier dispositivo**, siempre al correo registrado y con 10 minutos de vida: **crear cuenta** (la pantalla donde te registraste entra sola), **dispositivo nuevo** (el enlace pregunta "¿Eres tú?" con el navegador e IP; si apruebas, esa pantalla entra sola) y **recuperar la cuenta** (el enlace pide la contraseña nueva; la pantalla que lo pidió entra con ella; "No pedí esto" lo anula). Tabla `aprobaciones_ingreso` (solo guarda la huella del secreto). Va en una transacción | ⏳ Pendiente |
| 026 | `026_verificacion_en_la_base.sql` | La verificación en dos pasos también **en la base de datos**: las acciones del dueño y del admin solo se aceptan desde una sesión verificada (enlace del correo o dispositivo de confianza), así no se salta con la contraseña hablando directo con Supabase. El celular del dueño deja de ser público (se ve al confirmar la reserva); "Ya pagué" y "Cancelar" exigen la cuenta del jugador; la reserva guarda cómo va a pagar (`medio_pago`); estado nuevo "No se presentó". Requiere la 025. Va en una transacción. **Ejecutar primero en la base de prueba** | ⏳ Pendiente |
| 027 | `027_recargas_automaticas.sql` | Recargas que se confirman solas (antes era la 022, que en producción se ejecutó por error y se deshizo): hasta S/ 20 se suman al instante y se verifican después ("No llegó" anula y bloquea); avisos del banco desde un script de Gmail confirman recargas con el mismo monto, nombre y número del dueño (ver `docs/avisos-banco.md`). Requiere la 021. Va en una transacción. **Solo en la base de prueba por ahora** | 🧪 En prueba |
| 028 | `028_whatsapp_lo_confirma_el_dueno.sql` | El WhatsApp del jugador ya no lo marca él mismo: el dueño, al ver la reserva confirmada, dice si ese número tiene WhatsApp (columna `reservas.whatsapp_cliente`). Requiere la 026. Va en una transacción. **Solo en la base de prueba por ahora** | 🧪 En prueba |
| 029 | `029_efectivo_con_codigo_y_faltas.sql` | Efectivo con código: el jugador se compromete a ir; el dueño confirma (cobro de S/ 1) y en la cancha marca la reserva "pagada" con el código de 6 dígitos que solo ve el jugador (`claves_efectivo`, `reservas.pagado_en`). Si no se presenta: falta al jugador (tabla `faltas`, solo admins) y devolución del S/ 1 al dueño. Los admins suspenden cuentas a mano (`usuarios.suspendida_en`: ya no puede reservar). Limpia la prueba del adelanto. Requiere la 026. Va en una transacción. **Solo en la base de prueba por ahora** | 🧪 En prueba |
| 030 | `030_cierres_y_devoluciones.sql` | Cierres de cancha (un día, varios o hasta nuevo aviso; tabla `cierres_cancha`): los días cerrados no se pueden reservar y las reservas de esos días se cancelan. Las reservas confirmadas de jugadores solo se cancelan con `cancelar_reserva_dueno` ("la cancha no puede" = devolución completa; "el jugador lo pidió" = según la política); el S/ 1 no se devuelve. Las devoluciones (tabla `devoluciones`) tienen 48 h: el dueño marca "Ya devolví"; si vence o el jugador reclama, alerta para el admin. Requiere la 029. Va en una transacción. **Solo en la base de prueba por ahora** | 🧪 En prueba |
| 031 | `031_reportes_dueno_y_jugador.sql` | Reportes de dueños y jugadores: cada reserva reportada es un caso (tabla `casos`) con dos conversaciones aisladas con EasyFut, una con el dueño y otra con el jugador (tabla `mensajes_caso`); cada parte solo ve la suya y solo puede enviar mensajes de texto. El admin ve los casos agrupados por pareja dueño ↔ jugador, responde a cada uno y los cierra. "No me llegó" de una devolución abre el caso. Requiere la 030. Va en una transacción. **Solo en la base de prueba por ahora** | 🧪 En prueba |
| 032 | `032_paquetes_de_creditos.sql` | Créditos: 1 crédito = S/ 1 = 1 reserva. Paquetes con descuento que arma el admin (tabla `paquetes_creditos`; iniciales 20 por S/ 20, 50 por S/ 45, 100 por S/ 80). Regla fija en la base: nunca menos de S/ 0.80 por crédito, ni sumando la promoción (máximo 25 %). Las recargas guardan el paquete y los créditos (`recargas_saldo.paquete_id`, `.creditos`). Requiere la 027. Va en una transacción. **Solo en la base de prueba por ahora** | 🧪 En prueba |
| 033 | `033_recargas_seguras_y_avisos.sql` | Recargas: una sola pendiente a la vez y siempre con sesión verificada. Registro de dinero (`bitacora_dinero`): todo cambio en recargas, movimientos, paquetes, ajustes, claves, devoluciones y bloqueos queda anotado y no se puede editar ni borrar; los movimientos de saldo tampoco se editan. Cuadre diario del admin (`recargas_saldo.cuadrada_en`). Arreglo: rechazar una reserva en efectivo ya no cuenta como pago falso. Avisos push al dueño (`suscripciones_push`; la clave del servidor va en `secretos_easyfut` como `avisos_push`, ver `.env.example`). Requiere la 032. Va en una transacción. **Solo en la base de prueba por ahora** | 🧪 En prueba |
| 034 | `034_proteger_reservas_y_privacidad.sql` | Auditoría: el dueño ya no puede borrar, inventar ni editar reservas de jugadores (solo confirmar/rechazar y el WhatsApp), ni borrar canchas. El celular del jugador no sale de la base hasta confirmar (`contactos_de_reservas`; columnas de `reservas` con permiso de lectura una por una: **si agregas una columna a `reservas`, dale `grant select (columna)`** y súmala a `src/lib/columnasReserva.ts`). Bloqueos por reserva sin ver el número. Suspender bloquea el celular en EasyFut. La página de una reserva solo muestra datos personales a sus partes. Efectivo con plazo para que el dueño confirme. El registro de dinero anota cambios de reservas. Requiere la 033. Va en una transacción. **Solo en la base de prueba por ahora** | 🧪 En prueba |
| 035 | `035_correcciones_revision.sql` | Correcciones de la revisión con agentes ECC: se borra `historial_clientes` (dejaba adivinar celulares); "no se presentó" con disputa (`disputar_falta`, `admin_resolver_falta`; la falta en disputa no cuenta y, si el código se bloqueó, el crédito se devuelve solo cuando el admin confirma); candado por dueño en recargas (+ índice `recargas_una_abierta`); el dueño solo anota reservas confirmadas o bloqueos (`reservas.creada_por_dueno`); IP del jugador oculta; registro de dinero sin nombre ni celular; reintento de avisos push (`push_reintentar`); candado en reservas en paralelo; ajustes solo para admin; código de efectivo con azar seguro; códigos de reserva de 10 caracteres; índices. Requiere la 034. Va en una transacción. **Solo en la base de prueba por ahora** | 🧪 En prueba |
| 036 | `036_correcciones_segunda_revision.sql` | Segunda revisión con agentes ECC: las faltas revisadas quedan "resueltas" o "anuladas" y no se reabren (ni disputar de nuevo ni volver a marcar "no se presentó"); el dueño no puede mover el vencimiento de reservas de jugadores ni el celular de sus reservas anotadas; corrige la marca `creada_por_dueno` de reservas antiguas de jugadores; anular una falta no reabre el chat; límite por IP con candado; `pedir_recarga` informa errores reales; limpia datos personales ya guardados en el registro de dinero. Requiere la 035. Va en una transacción. **Solo en la base de prueba por ahora** | 🧪 En prueba |
| 037 | `037_avisos_push_oficiales.sql` | Revisión de seguridad: los avisos push solo se guardan si la dirección es de Google, Mozilla, Microsoft o Apple (`endpoint_push_oficial`); borra las que no lo sean y la base las rechaza con `endpoint_invalido`. Así nadie puede hacer que el servidor envíe avisos a un servidor cualquiera. Requiere la 033. Va en una transacción. **Solo en la base de prueba por ahora** | 🧪 En prueba |
| 038 | `038_pago_completo.sql` | Pago completo (propuestas P1 y P2 de `docs/propuesta-pago.drawio`): "Ya pagué" con número de operación (`reservas.operacion_pago`) y plazo del dueño para responder (`responder_antes`: 2 h, hasta 1 h antes del partido); rescate si avisó tarde y el horario sigue libre, o "pago tardío" (`pago_tardio`) que el dueño devuelve si le llegó; "Llegó otro monto" (`pago_incompleto`, `responder_monto`: 15 minutos para la diferencia; o "Pagué todo" con `reclamar_monto`, que pasa a EasyFut); "No me llegó" ya no cancela al toque: 30 minutos en revisión sin marca (`rechazar_pago`, `deshacer_rechazo` una vez), el jugador responde "Sí pagué" o "Tienes razón" (`responder_rechazo`), y si sigue sin llegar EasyFut decide (`admin_pagos_en_disputa`, `admin_resolver_pago`); `confirmar_pago`; historial de cada paso (`historial_pago`) y métricas por dueño (`admin_metricas_pago`); devoluciones con motivo `pago`; avisos push de cada paso al jugador, al dueño y a EasyFut (`push_aviso_paso`); lo vencido se cierra con su resultado al abrir la reserva o el panel (`cerrar_vencidas`). Arreglos: el dueño ya no cancela a mano un pago digital avisado (`usar_no_me_llego`), reseñas solo del jugador de la reserva, horarios libres sin pendientes vencidas ni canchas cerradas. Requiere la 037. Va en una transacción. **Solo en la base de prueba por ahora** | 🧪 En prueba |
| 039 | `039_seguridad_datos_pago.sql` | Seguridad: los números de Yape, Plin, cuentas y titular (`canchas.medios_pago`) ya no se leen de la tabla (antes cualquiera los podía leer por la API); `canchas` se lee por columnas, la página pública usa `medios_activos` (solo qué formas de pago hay) y el panel `medios_pago_de` (dueño o admin). Nadie borra su fila de `usuarios` ni su cancha desde la app (borraba en cascada reservas pagadas y saldo). Fotos y QR nuevos solo del Storage de EasyFut y medios de pago con campos conocidos (`validar_fotos_y_pagos`: `fotos_invalidas`, `pagos_invalidos`). El código funciona con o sin la 039. Requiere la 038. Va en una transacción. **Solo en la base de prueba por ahora** | 🧪 En prueba |
| 040 | `040_celular_con_sms.sql` | Celular verificado con código SMS (`docs/sms.md`): interruptor `ajustes_easyfut.sms_activo` (empieza apagado; lo enciende el admin en /admin → Rentadores con `admin_activar_sms`; `sms_activo()` lo lee cualquiera). Encendido, el jugador solo reserva con su celular verificado (`exigir_celular_verificado`: `celular_sin_verificar`) y el dueño se verifica solo con el código. Un celular verificado = una sola cuenta (índice único en `usuarios.celular_verificado`; `sincronizar_telefono` rechaza `celular_en_uso` y números que no son de Perú). El código funciona con o sin la 040. Requiere la 039. Va en una transacción | ⏳ Falta en testfut |
| 041 | `041_vista_cuentas.sql` | Cuentas con su rol. (1) Vista `vistas.cuentas` solo para el dashboard: correo, tipo (`Admin · Dueño`, `Admin · Jugador`, `Dueño`, `Jugador`), celular, créditos del dueño, suspensión y último ingreso; se ve en Table Editor → esquema `vistas` y la API no la lee. (2) `admin_cuentas` y `admin_resumen_cuentas` para la sección **Cuentas** de `/admin` (buscar por correo, nombre, celular o referencia y filtrar por tipo): solo admin con sesión verificada. Solo lee. Va en una transacción | ⏳ Falta en testfut |

**Prueba completa:** `supabase/pruebas/flujo_completo.sql` recorre todos los flujos en la base de prueba y lo deshace todo al final (sale en rojo a propósito con el resultado). Córrela después de cada migración.
Última corrida: **185 de 185 bien ✅** en la base de prueba, con todas hasta la 039 (3-dic-2026).

> Desde la 019, las migraciones 001–018 muestran los **nombres antiguos**. Los nombres actuales están en la 019 y en el diagrama de la base de datos.

## Plantillas de correo (Supabase → Authentication → Emails → Templates)

Supabase solo deja editar las plantillas **después de configurar un correo propio (SMTP)**.
Mientras tanto la app funciona con el **enlace** que manda Supabase ("Confirm email address" al crear
cuenta, "Log In" al entrar desde un dispositivo nuevo, "Reset Password" al recuperar la cuenta). Desde
la 025 el enlace se puede abrir en **cualquier dispositivo**: la pantalla que lo pidió sigue sola.

Para que el enlace de Supabase también venza a los 10 minutos: *Authentication → Sign In / Providers →
Email → Email OTP Expiration* = `600` (segundos).

> El correo de Supabase tiene un límite bajo de envíos por hora para todo el proyecto. Para el público
> conviene configurar un SMTP propio (Authentication → Emails → SMTP Settings).

| Plantilla en Supabase | Archivo | Asunto |
|---|---|---|
| **Confirm signup** | `supabase/plantillas/confirmar_registro.html` | `Tu código de EasyFut: {{ .Token }}` |
| **Magic Link** | `supabase/plantillas/codigo_ingreso.html` | `Código para entrar a EasyFut: {{ .Token }}` |

## Si algo falla

- Error en rojo al ejecutar → no sigas con la siguiente; revisa el mensaje.
- La app dice que falta una función aunque la ejecutaste → ejecuta:

  ```sql
  notify pgrst, 'reload schema';
  ```

## Reglas para nuevas migraciones

- Nombre: `NNN_descripcion_corta.sql` con el número siguiente (010, 011…).
- Nunca edites una migración ya ejecutada: crea una nueva.
- Si agregas una columna editable a `canchas`, añádela también al `grant update (...)` de la 015; si no, la app no podrá guardarla.
- **Contra inyección SQL:** nunca armes SQL juntando texto (`execute '…' || p_texto`); usa parámetros. Toda función `security definer` lleva `set search_path = public`.
- En el código, el texto que escribe una persona nunca va directo dentro de `.or(...)` u otros filtros de texto de Supabase: límpialo primero (ver `textoDeBusqueda` en `ListaCanchas.tsx`).
- Escríbelas para que se puedan ejecutar dos veces sin romper nada
  (`if not exists`, `create or replace`, `drop policy if exists`).
