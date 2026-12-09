import PaginaLegal, { type Seccion } from "@/components/PaginaLegal";
import { EMPRESA } from "@/lib/empresa";

export const metadata = { title: "Política de privacidad" };

// Basado en los datos que la app realmente guarda (hasta la migración 046), según la Ley 29733 de
// Protección de Datos Personales y su reglamento. Cuenta qué datos se guardan, sin detallar cómo
// funcionan las protecciones (límites, revisiones internas). Si la app empieza a guardar algo nuevo,
// pide otro permiso o usa otro proveedor, agrégalo aquí y cambia VERSION_LEGAL (src/lib/empresa.ts).
const SECCIONES: Seccion[] = [
  {
    titulo: "Quién es responsable de tus datos",
    parrafos: [
      `${EMPRESA.responsable}, RUC ${EMPRESA.ruc}. Contacto: ${EMPRESA.contactoEmail}.`,
      `Tus datos forman parte del banco de datos personales «${EMPRESA.bancoDatos}»${
        EMPRESA.registroAnpd
          ? `, inscrito en el Registro Nacional de Protección de Datos Personales con el código ${EMPRESA.registroAnpd}`
          : ""
      }, y se tratan según la Ley 29733 de Protección de Datos Personales y su reglamento.`,
    ],
  },
  {
    titulo: "Qué datos guardamos",
    parrafos: [
      "Tu cuenta: nombre, correo, contraseña (guardada cifrada: nadie la puede leer, ni EasyFut), celular y si está verificado, y si usas EasyFut como jugador o como rentador.",
      "Tus reservas: cancha, fecha, hora, monto, forma de pago y estado; el número de operación que escribes al avisar un pago y cada paso de ese pago (aviso, confirmación, reclamo o devolución).",
      "Si eres rentador: la información de tus canchas (dirección, ubicación, fotos, horarios, precios y medios de pago), tus créditos y tus recargas con su número de operación. Si subes el QR de tu Yape o Plin, guardamos solo el código recortado (no la captura completa), lo que dice y cuándo lo revisó EasyFut.",
      "Tus mensajes: los chats con el rentador o con otros jugadores («Falta un jugador»), los reportes que haces y las conversaciones con EasyFut sobre un caso.",
      "Seguridad: la IP y el navegador desde los que usas EasyFut y un registro de la actividad de tu cuenta (accesos, movimientos de créditos, faltas y sanciones), para proteger tu cuenta y evitar fraudes.",
      "Avisos: si activas los avisos en tu celular, la dirección que da tu navegador para recibirlos.",
      "Tu ubicación: si tocas «Mostrar canchas más cercanas a mí», tu ubicación se usa en tu propio celular para calcular distancias. Para ordenar los partidos que buscan jugador se envía una ubicación aproximada (unos 100 metros) solo en ese momento: no se guarda.",
      "Tu aceptación: qué versión de estos textos aceptaste al crear tu cuenta y cuándo.",
    ],
  },
  {
    titulo: "Para qué los usamos",
    parrafos: [
      "Para crear y proteger tu cuenta, gestionar tus reservas y pagos, que el rentador pueda contactarte y confirmar tu pago, mostrarte los partidos que buscan jugador, enviarte los códigos y avisos que pidas, atender reportes y reclamos, y prevenir abusos (reservas falsas, pagos falsos, acoso o estafas).",
      "Solo pedimos los datos que la app necesita para funcionar. No los usamos para nada que no esté en esta política: no vendemos tus datos, no los usamos para publicidad (nuestra ni de terceros) y no usamos herramientas de analítica o seguimiento.",
    ],
  },
  {
    titulo: "Tu consentimiento",
    parrafos: [
      "Al crear tu cuenta marcas una casilla para decir que leíste y aceptas esta política y los Términos y condiciones. Sin esa casilla no se crea la cuenta.",
      "Para crear una cuenta debes tener 14 años o más. Si tienes menos de 18, hazlo con el conocimiento de tus padres o tutores.",
      "Tu nombre, correo, celular y contraseña son necesarios para crear la cuenta y reservar: sin ellos no podemos darte el servicio. Lo demás (ubicación, avisos, fotos) es opcional.",
      "Puedes retirar tu consentimiento cuando quieras escribiéndonos (ver «Tus derechos»): dejamos de usar tus datos y eliminamos tu cuenta, salvo lo que debamos guardar por ley o mientras haya un reclamo abierto.",
      "Si algún día quisiéramos usar tus datos para algo nuevo, te lo pediremos aparte.",
    ],
  },
  {
    titulo: "Permisos que pide la app",
    parrafos: [
      "EasyFut pide un permiso solo cuando tocas el botón que lo necesita, y todos son opcionales: si dices que no, el resto de la app funciona igual.",
      "Ubicación: al tocar «Mostrar canchas más cercanas a mí», para ordenar las canchas y los partidos por distancia. No la guardamos.",
      "Notificaciones: si activas los avisos, para contarte lo que pasa con tus reservas y tus pagos aunque EasyFut esté cerrado.",
      "Fotos y archivos (o la cámara): solo si eres rentador, al subir las fotos de tu cancha o el QR de tu Yape o Plin. Solo se sube la imagen que eliges.",
      "Puedes quitar cualquier permiso cuando quieras desde la configuración de tu navegador o de tu celular.",
    ],
  },
  {
    titulo: "Cookies y datos en tu dispositivo",
    parrafos: [
      "Usamos solo las cookies y el almacenamiento que la app necesita para funcionar: mantener tu sesión abierta, recordar que este dispositivo ya se verificó con el código de tu correo y si estás en modo jugador o rentador, y guardar en tu propio dispositivo borradores y preferencias.",
      "No usamos cookies de publicidad ni de analítica. Si borras las cookies, tendrás que volver a ingresar y verificar el dispositivo.",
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
      "Estos proveedores pueden guardar o procesar datos fuera del Perú (por ejemplo, en Estados Unidos). Solo reciben lo necesario para su servicio.",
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
      `Puedes pedir el acceso a tus datos (saber cuáles tenemos), su rectificación (corregirlos), su cancelación (eliminarlos) u oponerte a que los usemos, y también retirar tu consentimiento. Escribe a ${EMPRESA.contactoEmail} desde el correo de tu cuenta.`,
      `Para eliminar tu cuenta, escríbenos a ${EMPRESA.contactoEmail} desde el correo de tu cuenta con el asunto «Eliminar mi cuenta». La eliminamos junto con tus datos, salvo lo que debamos guardar por ley o mientras haya una reserva, un pago o un reclamo pendiente, y te avisamos cuando esté hecho.`,
      "Responderemos en un máximo de 20 días hábiles si pides acceso y de 10 días hábiles si pides rectificación, cancelación u oposición, como indica el reglamento de la Ley 29733.",
      "Si no estás conforme con nuestra respuesta, puedes acudir a la Autoridad Nacional de Protección de Datos Personales.",
    ],
  },
  {
    titulo: "Cambios a esta política",
    parrafos: [
      "Si cambiamos esta política, actualizamos la fecha de arriba. Si el cambio es importante o es un uso nuevo de tus datos, te avisaremos en la app y te pediremos aceptarlo otra vez.",
    ],
  },
];

export default function Privacidad() {
  return (
    <PaginaLegal
      titulo="Política de privacidad"
      actualizado="9 de diciembre de 2026"
      intro="Te contamos de forma clara qué datos guarda EasyFut, para qué, quién puede verlos y cómo ejercer tus derechos."
      secciones={SECCIONES}
      otro={{ href: "/terminos", texto: "Términos y condiciones" }}
    />
  );
}
