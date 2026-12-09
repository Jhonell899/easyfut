# Correos de EasyFut con Gmail (sin dominio propio)

Los códigos para crear la cuenta, entrar desde un dispositivo nuevo y cambiar la contraseña
los envía Supabase. Con su correo de fábrica hay un límite muy bajo de correos por hora para
todo el proyecto y solo llegan a los miembros del equipo. Por eso sale "límite de correos" al
registrarse o recuperar la contraseña.

La solución es que Supabase envíe los correos con una cuenta de Gmail (SMTP propio).
Hazlo **primero en la base de prueba (testfut)** y, cuando funcione, repítelo en producción.

## 1. Preparar la cuenta de Gmail (la haces tú)

1. Entra a la cuenta `easyfutinquiries@gmail.com` (o la que vaya a enviar los correos).
2. Ve a **Cuenta de Google → Seguridad** y activa la **Verificación en dos pasos**.
3. Abre **Contraseñas de aplicaciones** (myaccount.google.com/apppasswords).
4. Crea una con el nombre "Supabase EasyFut". Google te muestra 16 letras: **cópialas en ese momento**
   (no se vuelven a ver). No es tu contraseña de Gmail y se puede borrar cuando quieras.
5. No la guardes en ningún archivo del repositorio. Solo va en el paso 2.

## 2. Ponerla en Supabase

**Authentication → Emails → SMTP Settings** → activa **Enable custom SMTP**:

| Campo | Valor |
|---|---|
| Sender email | `easyfutinquiries@gmail.com` (la misma cuenta del paso 1) |
| Sender name | `EasyFut` |
| Host | `smtp.gmail.com` |
| Port number | `465` (si falla, prueba `587`) |
| Username | `easyfutinquiries@gmail.com` |
| Password | las 16 letras de la contraseña de aplicación (sin espacios) |
| Minimum interval between emails | `60` segundos (la app ya espera ese tiempo para "Reenviar") |

Guarda.

## 3. Subir el límite de correos

Al activar el SMTP propio, Supabase pone un límite inicial bajo. Súbelo en
**Authentication → Rate Limits → "Rate limit for sending emails"**: por ejemplo **100 por hora**.

Gmail deja enviar unos **500 correos al día**. Para lanzar alcanza; si un día se pasa, Google
frena la cuenta por 24 horas. Cuando EasyFut crezca, compra un dominio (por ejemplo `easyfut.pe`)
y usa Resend o Brevo, que permiten miles al día y llegan mejor a la bandeja de entrada.

## 4. Pegar las plantillas

Con SMTP propio ya se pueden editar los correos (**Authentication → Emails → Templates**).
Las plantillas **no se crean**: Supabase ya trae una lista fija (Confirm sign up, Invite user,
Magic link or OTP, Change email address, Reset password, Reauthentication). Se cambian **tres**,
una por una: toca su nombre en la lista, copia el **asunto** en *Subject*, abre el archivo, copia
**todo** su contenido en el cuerpo del mensaje (también el comentario de arriba: no se ve en el
correo), **guarda** y vuelve a la lista para la siguiente.

| Plantilla en Supabase | Archivo | Subject (asunto) |
|---|---|---|
| **Confirm sign up** | `supabase/plantillas/confirmar_registro.html` | `Tu código de EasyFut: {{ .Token }}` |
| **Magic link or OTP** | `supabase/plantillas/codigo_ingreso.html` | `Código para entrar a EasyFut: {{ .Token }}` |
| **Reset password** | `supabase/plantillas/recuperar_contrasena.html` | `Código para cambiar tu contraseña de EasyFut: {{ .Token }}` |

Las tres mandan **solo el código** (se escribe en la pantalla "Revisa tu correo" de la app):
sin botón ni enlace, para que nadie pueda engañar con un correo falso que lleve a otra página.
Si ya las habías pegado con el botón, vuelve a pegarlas (desde el 9-dic-2026 no lo traen).

No cambies `{{ .Token }}`: Supabase lo reemplaza por el código de cada persona. Las otras plantillas (Invite user, Change Email Address, Reauthentication)
la app no las usa: pueden quedar como están.

### Que el código dure 10 minutos

En **Authentication → Sign In / Providers → Email**:

- **Email OTP Expiration**: `600` (segundos = 10 minutos; la app y los correos dicen 10 minutos).
- **Email OTP Length**: `6` (la app acepta de 6 a 10 dígitos).

## 5. Probar

1. En localhost (que usa testfut), crea una cuenta con un correo que no sea del equipo.
2. Debe llegar el código de EasyFut en menos de un minuto (revisa también Spam). Escríbelo en
   la pantalla "Revisa tu correo": debe entrar.
3. Prueba "Olvidé mi contraseña": escribe el código y crea la contraseña nueva.
4. Entra desde otro navegador: te pide el código de dispositivo nuevo.
5. Si no llega: **Authentication → Logs** muestra el error de SMTP (casi siempre es la
   contraseña de aplicación mal copiada o el puerto).

## Seguridad

- La contraseña de aplicación solo sirve para enviar correos con esa cuenta. Si se filtra,
  bórrala en Contraseñas de aplicaciones y crea otra.
- Nunca la pongas en `.env`, en el código ni en un mensaje: solo en Supabase.
