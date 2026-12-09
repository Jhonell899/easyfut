# ✅ Pendientes de EasyFut

Marca con `[x]` lo que vayas terminando. Para trabajar una tarea, créala como *Issue* en GitHub.

## 1. Antes de lanzar al público
- [x] Verificación en dos pasos (código al correo) al entrar desde un dispositivo nuevo (migración 018)
- [x] Cambiar entre modo dueño y modo jugador
- [x] Respaldo del código en GitHub
- [x] CI: tipos, pruebas, build, base de datos desechable con todas las migraciones y la prueba completa, y la app completa en un navegador en cada subida (`docs/ci-cd.md`)
- [x] CD: revisión de cada despliegue de Vercel (páginas, cabeceras, zonas privadas, sin claves en el navegador)
- [ ] **CI/CD, lo que configuras tú** (`docs/ci-cd.md`, sección 3): proteger `main` (4 revisiones), seguridad del código en GitHub, variables opcionales de la revisión de despliegues, variables *Preview* de Vercel con testfut y revisar la integración de Supabase con GitHub
- [ ] **Respaldo de la base** (`docs/respaldos.md`): el diario en la nube está listo en la carpeta `easyfut-respaldos` del Escritorio. Falta crear el repositorio **privado** en GitHub, sus 2 secretos y correr el primero. La copia de los lunes en tu PC (`scripts/respaldo.ps1`) es la segunda, opcional
- [x] Protección contra reservas falsas
- [x] Prueba de seguridad y arreglos: cabeceras, contraseña de 8, hueco de "Ya pagué"
- [ ] Publicar en internet (Vercel) con `https`
- [x] App instalable en el celular (PWA): ícono, nombre, pantalla completa
- [ ] **Correo propio (SMTP)**: obligatorio antes de lanzar. Sin él, Supabase solo envía correos a los miembros del equipo del proyecto y no deja editar las plantillas. Pasos con Gmail (sin dominio): `docs/correo.md`
- [ ] **Celular verificado por SMS** (migración 040, `docs/sms.md`): listo con el interruptor apagado. Para encenderlo falta el proveedor de SMS (Twilio, ~US$ 0,25 por SMS)
- [ ] Borrar las canchas de ejemplo y cargar las reales
- [ ] Términos y privacidad: al día con la app hasta la 046 (9-dic-2026), con tus datos de responsable, casilla de aceptación obligatoria al crear la cuenta (se guarda qué versión aceptó: `acepta_legal`, en `src/lib/empresa.ts` → `VERSION_LEGAL`), permisos, cookies, edad mínima (14 años) y derechos con sus plazos. Falta: tu **domicilio** (`NEXT_PUBLIC_EMPRESA_DOMICILIO` en Vercel), **inscribir el banco de datos** «Usuarios de EasyFut» en la ANPD y poner su código (`NEXT_PUBLIC_EMPRESA_REGISTRO_ANPD`), un botón **«Eliminar mi cuenta»** si vas a Play Store, y revisarlo con un abogado
- [x] Actualizar dependencias: `npm audit` sin avisos (postcss forzado a 8.5 dentro de Next). Falta decidir Next 16, TypeScript 7 y web-push 4 (cambios grandes)

## 2. Para los jugadores
- [x] Cancelar su propia reserva mientras no haya avisado el pago
- [x] Buscar por nombre o distrito y ordenar por precio
- [x] Buscar "libre hoy / mañana a tal hora" (migración 017)
- [x] Agregar el partido al calendario del celular
- [x] Compartir la reserva con el equipo
- [x] Reseñas verificadas con estrellas y respuesta del dueño (migración 017)
- [x] Señales de confianza: partidos jugados, dueño verificado, reseñas respondidas

## 3. Para los dueños
- [x] Política de cancelación por cancha, con opciones fijas y justas (migración 016)
- [x] Código de la reserva en el mensaje del pago, para conciliar
- [ ] Membresía mensual para dueños (cobro, prueba gratis, pausa si no paga)
- [x] Agenda del día con todas las canchas
- [x] ~~Encargados~~ (quitados en la 020: cada cancha se maneja solo con la cuenta del dueño)
- [x] Resumen de ingresos: hoy, semana y mes
- [ ] Reservas fijas (todos los martes 8 pm)
- [ ] Canchas divididas (una de 7 dentro de una de 11)
- [x] Botón para avisar al cliente "tu reserva está confirmada"
- [ ] **QR de pago revisado por EasyFut** (migración 045): listo en el código y ejecutada en testfut (9-dic-2026). Falta correr ahí la prueba completa y, en producción, avisar a los dueños que tenían QR que lo vuelvan a subir (los antiguos se quitan). Después, borrar a mano los archivos de QR antiguos del Storage (consulta al final de la 045)
- [ ] **«Confirma con tu contraseña» sin abrir otra sesión** (migración 046): listo en el código. Arregla que, al escribir la contraseña para subir el QR o cambiar los medios de pago, la base respondiera «No tienes permiso». Ya está en testfut (9-dic-2026). Falta ejecutarla en producción (después de la 045): sin ella, esa ventana no funciona.

## 4. Para el administrador
- [x] Pestaña Canchas: publicar/pausar, gestionar y ver la agenda de cualquier cancha
- [ ] Aprobar canchas antes de publicarse
- [ ] Ver todas las reservas y estadísticas generales

## 5. Más adelante
- [ ] Casilla anti-robots (Cloudflare Turnstile)
- [ ] Pago con tarjeta / Yape automático (Culqi o Mercado Pago, requiere RUC)
- [ ] Código por WhatsApp con Meta (`supabase/migraciones/pausadas/007`)
- [ ] App en Play Store (Capacitor)
