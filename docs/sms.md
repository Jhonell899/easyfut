# Celular verificado con código SMS (migración 040)

Con la verificación por SMS **encendida**:

- **Jugadores:** crear la cuenta sigue igual (código al correo). La **primera vez que reservan**
  les pide un código SMS, una sola vez. La reserva usa siempre ese número verificado.
- **Dueños:** confirman su celular con el código SMS y ya pueden publicar, sin esperar a EasyFut.
  La aprobación a mano en /admin → Rentadores queda de respaldo.
- **Un celular verificado = una sola cuenta.** Como hay que recibir el SMS, nadie puede quitarle
  el número a otra persona registrándose antes con él.

**Apagada** (así empieza), todo funciona como antes: los jugadores reservan con el celular que
escriben y los dueños se aprueban a mano. El interruptor está en **/admin → Rentadores →
Verificación por SMS**.

Hazlo **primero en la base de prueba (testfut)**. Antes ejecuta la migración 040 y la prueba
completa.

## 1. Probar gratis, sin enviar SMS (testfut)

Supabase deja poner **números de prueba** con un código fijo: no envía nada y no cuesta.

1. Supabase de **testfut** → **Authentication → Sign In / Providers → Phone** → actívalo.
2. **SMS provider: Twilio.** Supabase pide datos de un proveedor aunque con números de prueba
   no envía nada. Si todavía no tienes cuenta de Twilio, pon datos de mentira, por ejemplo:
   - Account SID: `AC00000000000000000000000000000000`
   - Auth Token: `prueba`
   - Message Service SID: `MG00000000000000000000000000000000`
3. ⚠️ **Enable phone confirmations: encendido.** Si se apaga, Supabase acepta cualquier número
   sin pedir el código.
4. **SMS OTP Expiry:** `300` (5 minutos). **SMS OTP Length:** `6`.
5. **Test Phone Numbers and OTPs:** `51900000001=123456, 51900000002=123456`
   y una fecha de vencimiento (por ejemplo, dentro de un mes). Guarda.
6. En **/admin → Rentadores → Verificación por SMS → Encender**.
7. Prueba en localhost:
   - **Jugador:** con una cuenta nueva, elige un horario → en "Tus datos" sale *Verifica tu
     celular para reservar* → escribe `900000001` → *Enviarme un código por SMS* → código
     `123456` → ✓ → **Reservar**.
   - **Dueño:** con una cuenta de dueño nueva, en el panel sale *Confirma tu celular* →
     `900000002` → código `123456` → la página se recarga y ya puede publicar.
   - **Mismo número en otra cuenta:** con otra cuenta, intenta verificar `900000001`: debe decir
     *"Ese número ya está verificado en otra cuenta"*.

## 2. SMS de verdad (Twilio)

1. Crea tu cuenta en [twilio.com](https://www.twilio.com) (la creas tú). La **cuenta de prueba**
   trae un crédito: solo envía a números que verifiques en Twilio (tu celular) y el mensaje dice
   que es de prueba. Sirve para ver llegar un SMS real.
2. En la consola de Twilio copia el **Account SID** y el **Auth Token**, y crea un **Messaging
   Service** con un número que pueda enviar SMS a Perú. Copia su **Message Service SID**.
3. En Supabase → **Phone** → reemplaza los datos de mentira por los de Twilio. Esas claves van
   **solo en Supabase**: nunca en el repositorio, en `.env` ni en un mensaje.
4. **SMS Message** (el texto del SMS): `Tu codigo de EasyFut es {{ .Code }}`
   (sin tildes: así entra en un solo SMS y cuesta menos).
5. **Authentication → Rate Limits → SMS:** ajusta cuántos SMS por hora se pueden enviar.

**Costo:** cerca de **US$ 0,25 por SMS** a Perú ([precios de Twilio](https://www.twilio.com/en-us/sms/pricing/pe)).
Se paga uno por cada jugador la primera vez que reserva (más los reenvíos) y uno por cada dueño.

## 3. En producción

Repite el paso 2 en el Supabase de producción (con Twilio de verdad, **sin números de prueba**)
y enciende el interruptor en /admin cuando quieras empezar a pedir el código.

## Si algo sale mal

| Qué pasa | Qué hacer |
|---|---|
| Sale "La verificación del celular todavía no está disponible" | El proveedor de SMS no está bien configurado. Apaga el interruptor en /admin y revisa *Authentication → Logs* |
| No llega el SMS | *Authentication → Logs* y el registro de mensajes de Twilio (número sin permiso en la cuenta de prueba, saldo, país) |
| "Ese número ya está verificado en otra cuenta" | Es lo esperado. Si el número es de verdad de esa persona, en /admin → Rentadores se puede quitar la confirmación de la otra cuenta |

## Seguridad

- Mantén **Enable phone confirmations** encendido.
- **Borra los números de prueba antes de lanzar:** quien los conozca puede verificarlos.
- Si se filtra el Auth Token de Twilio, cámbialo en Twilio y pon el nuevo en Supabase.
