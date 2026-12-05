import PaginaLegal, { type Seccion } from "@/components/PaginaLegal";
import { EMPRESA } from "@/lib/empresa";

export const metadata = { title: "Política de privacidad" };

// BORRADOR basado en los datos que la app realmente guarda (hasta la migración 045). Antes de
// lanzar, revísalo con un abogado (Ley 29733 de Protección de Datos Personales). Si la app
// empieza a guardar algo nuevo o usa otro proveedor, agrégalo aquí.
const SECCIONES: Seccion[] = [
  {
    titulo: "Quién es responsable de tus datos",
    parrafos: [`${EMPRESA.responsable}, RUC ${EMPRESA.ruc}. Contacto: ${EMPRESA.contactoEmail}.`],
  },
  {
    titulo: "Qué datos guardamos",
    parrafos: [
      "Tu cuenta: nombre, correo, contraseña (guardada cifrada: nadie la puede leer, ni EasyFut), celular y si está verificado, y si usas EasyFut como jugador o como rentador.",
      "Tus reservas: cancha, fecha, hora, monto, forma de pago y estado; el número de operación que escribes al avisar un pago y cada paso de ese pago (aviso, confirmación, reclamo o devolución).",
      "Si eres rentador: la información de tus canchas (dirección, ubicación, fotos, horarios, precios y medios de pago), tus créditos y tus recargas con su número de operación. Si subes el QR de tu Yape o Plin, guardamos solo el código recortado (no la captura completa), lo que dice y cuándo lo revisó EasyFut.",
      "Tus mensajes: los chats con el rentador o con otros jugadores («Falta un jugador»), los reportes que haces y las conversaciones con EasyFut sobre un caso.",
      "Seguridad: la IP y el navegador de los dispositivos desde los que entras (para la verificación en dos pasos), la IP desde la que se hace una reserva (para evitar reservas falsas), el registro de movimientos de créditos, y las faltas y sanciones de tu cuenta.",
      "Avisos: si activas los avisos en tu celular, la dirección que da tu navegador para recibirlos.",
      "Tu ubicación: si tocas \"Ver canchas cerca de mí\", tu ubicación se usa en tu propio celular para calcular distancias. Para ordenar los partidos que buscan jugador se envía una ubicación aproximada (unos 100 metros) solo en ese momento: no se guarda.",
    ],
  },
  {
    titulo: "Para qué los usamos",
    parrafos: [
      "Para crear y proteger tu cuenta, gestionar tus reservas y pagos, que el rentador pueda contactarte y confirmar tu pago, mostrarte los partidos que buscan jugador, enviarte los códigos y avisos que pidas, atender reportes y reclamos, y prevenir abusos (reservas falsas, pagos falsos, acoso o estafas).",
      "No vendemos tus datos ni los usamos para publicidad de terceros.",
    ],
  },
  {
    titulo: "Quién puede verlos",
    parrafos: [
      "El rentador de la cancha que reservas ve tu nombre y el historial de tus reservas en EasyFut (cuántas pagaste, dejaste vencer o no se pagaron). Tu celular lo ve recién cuando confirma tu reserva.",
      "Cuando el rentador confirma tu pago en la app se abre un chat entre tú y ese rentador (uno solo para todas tus reservas con él). Solo lo ven ustedes dos; se puede escribir hasta 2 días después de su último partido.",
      "En «Falta un jugador», quien reservó y quien se apunta ven solo el primer nombre del otro, nunca su celular ni su correo. El rentador no lee ese chat.",
      "Si alguien reporta un chat, el equipo de EasyFut puede leer los mensajes de ese chat para revisarlo. No compartas contraseñas ni códigos por los chats.",
      "Los medios de pago de una cancha los ve quien tiene una reserva en ella, porque los necesita para pagar. El celular del rentador lo ven sus jugadores cuando confirma la reserva.",
      "El QR de pago del rentador se guarda en la base de datos, nunca en un enlace público. Lo ve el rentador, el equipo de EasyFut que lo revisa y el jugador de una reserva solo mientras la tiene que pagar, por 10 minutos cada vez. Cada vez que se muestra queda anotado quién lo vio.",
      "Si avisas un pago con su número de operación, el rentador lo ve para encontrarlo en su cuenta. El equipo de EasyFut puede ver los datos de las cuentas, reservas y pagos para dar soporte, resolver reclamos y prevenir fraudes.",
    ],
  },
  {
    titulo: "Proveedores que usamos",
    parrafos: [
      "Supabase (base de datos, cuentas y fotos), Vercel (donde funciona la app), Google (envío de correos desde Gmail) y GitHub (copias de seguridad cifradas). Si activas los avisos, los entrega el servicio de tu navegador (Google, Apple, Mozilla o Microsoft). Cuando se active la verificación por SMS, los códigos los envía Twilio.",
      "OpenStreetMap muestra los mapas y, cuando un rentador escribe la dirección de su cancha, ayuda a ubicarla. Al ver un mapa, tu navegador le pide las imágenes directamente.",
      "Estos proveedores pueden guardar o procesar datos fuera del Perú. Solo reciben lo necesario para su servicio.",
    ],
  },
  {
    titulo: "Cuánto tiempo y cómo los protegemos",
    parrafos: [
      "Guardamos los datos mientras tu cuenta esté activa o mientras sean necesarios para el historial de reservas, los pagos y los reclamos. Las cuentas que no verifican su correo se eliminan.",
      "Hacemos copias de seguridad de la base de datos, cifradas: se guardan hasta 12 meses y después se borran solas.",
      "El acceso está restringido por reglas de seguridad en la base de datos: cada rentador solo ve lo de sus canchas y cada jugador solo lo suyo. Entrar desde un dispositivo nuevo pide un código enviado a tu correo.",
    ],
  },
  {
    titulo: "Tus derechos",
    parrafos: [
      `Puedes pedir acceso, corrección o eliminación de tus datos, u oponerte a su uso, escribiendo a ${EMPRESA.contactoEmail}. Responderemos dentro de los plazos de la Ley 29733.`,
      "Si no estás conforme con nuestra respuesta, puedes acudir a la Autoridad Nacional de Protección de Datos Personales.",
    ],
  },
];

export default function Privacidad() {
  return (
    <PaginaLegal
      titulo="Política de privacidad"
      actualizado="diciembre de 2026"
      intro="Te contamos de forma clara qué datos guarda EasyFut, para qué y quién puede verlos."
      secciones={SECCIONES}
      otro={{ href: "/terminos", texto: "Términos y condiciones" }}
    />
  );
}
