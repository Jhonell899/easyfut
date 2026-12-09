import PaginaLegal, { type Seccion } from "@/components/PaginaLegal";
import { EMPRESA } from "@/lib/empresa";

export const metadata = { title: "Términos y condiciones" };

// BORRADOR: describe cómo funciona hoy la app (hasta la migración 046). Antes de lanzar,
// hazlo revisar por un abogado (sobre todo la edad mínima). Si cambia cómo funciona algo, cambia
// también este texto y VERSION_LEGAL (src/lib/empresa.ts).
const SECCIONES: Seccion[] = [
  {
    titulo: "Qué es EasyFut",
    parrafos: [
      "EasyFut es una plataforma que conecta a jugadores con dueños de canchas deportivas (\"rentadores\") para reservar horarios. EasyFut no es dueña de las canchas ni presta el servicio de alquiler: ese servicio lo presta cada rentador.",
      `Responsable de la plataforma: ${EMPRESA.responsable}, RUC ${EMPRESA.ruc}. Contacto: ${EMPRESA.contactoEmail}.`,
    ],
  },
  {
    titulo: "Cuentas",
    parrafos: [
      "Para crear una cuenta debes tener 14 años o más; si tienes menos de 18, usa EasyFut con el conocimiento de tus padres o tutores. Al crearla marcas que aceptas estos términos y la Política de privacidad.",
      "Para reservar, apuntarte a un partido o publicar canchas necesitas una cuenta con tu correo confirmado. Para reservar necesitas además un celular vinculado a tu cuenta; cuando EasyFut active la verificación por SMS, ese celular debe confirmarse con un código. Un celular verificado solo puede estar en una cuenta.",
      "Para publicar canchas tu celular debe estar verificado. Cada cancha se administra solo desde la cuenta de su rentador.",
      "Cuando entras desde un dispositivo nuevo te pedimos un código que llega a tu correo. Eres responsable de la veracidad de tus datos y del uso de tu cuenta: no compartas tu contraseña ni tus códigos.",
    ],
  },
  {
    titulo: "Reservas y pagos",
    parrafos: [
      "Al reservar, el horario queda separado por 10 minutos. Cada cancha muestra sus formas de pago: Yape, Plin, transferencia, depósito o efectivo en la cancha. Si el rentador tiene un QR de pago aprobado por EasyFut, lo ves en la app mientras pagas, por 10 minutos cada vez.",
      "Con pago digital, pagas directamente al rentador y avisas con el botón \"Ya pagué\" y el número de operación. Si no avisas en esos 10 minutos, el horario se libera. El rentador tiene hasta 2 horas para confirmar o decir que no le llegó (y siempre hasta 1 hora antes del partido). Si dice que no le llegó o que llegó otro monto, puedes responder en la app; si no se ponen de acuerdo, EasyFut revisa lo que muestran los dos y decide.",
      "Con efectivo, te comprometes a ir y pagar en la cancha. Cuando el rentador confirma, la app te muestra un código de 6 dígitos que solo tú ves; se lo das al llegar y el rentador marca la reserva como pagada.",
      "El pago se hace siempre directamente al rentador: EasyFut no recibe, retiene ni procesa tu dinero. La reserva queda confirmada cuando el rentador la confirma.",
      "Puedes cancelar tu reserva desde la app sin costo mientras no hayas avisado el pago.",
      "Después de pagar, cada cancha aplica una de tres políticas de cancelación fijas (Flexible, Moderada o Estricta), que ves antes de reservar. La devolución que corresponda la hace el rentador por el mismo medio de pago, en un máximo de 48 horas. Si no te llega, puedes reclamar en la app y EasyFut revisa el caso.",
      "En todas las canchas, si el rentador cancela o la cancha no se puede usar, recibes la devolución completa o eliges otro horario. Si no llegas sin avisar, no hay devolución; en una reserva en efectivo, además, se registra una falta (puedes disputarla en la app).",
    ],
  },
  {
    titulo: "«Falta un jugador»",
    parrafos: [
      "El rentador puede publicar que a un partido confirmado le faltan jugadores. Los partidos se muestran en la app, sin datos de quien reservó.",
      "Si te apuntas, se abre un chat solo entre tú y quien reservó, donde cada uno ve el primer nombre del otro. EasyFut no comparte sus celulares ni correos, y el rentador no lee ese chat. El rentador puede cerrar el chat y volver a ofrecer el cupo.",
      "Lo que acuerden entre jugadores (por ejemplo, pagar su parte o la hora de llegada) es entre ustedes: EasyFut no cobra ni garantiza esos acuerdos.",
    ],
  },
  {
    titulo: "Tarifa para rentadores",
    parrafos: [
      "Publicar canchas es gratis. EasyFut cobra al rentador 1 crédito (S/ 1) por cada reserva hecha por la app que el rentador confirma; si después la cancela, ese crédito no se devuelve. Si el jugador de una reserva en efectivo no se presenta, el crédito se devuelve. No se cobran las reservas vencidas o canceladas antes de confirmar, los horarios bloqueados ni las reservas que el rentador anota por su cuenta. El jugador no paga nada a EasyFut.",
      "Cada rentador nuevo recibe créditos de regalo para sus primeras reservas. Después recarga créditos por Yape o transferencia BCP desde su panel, eligiendo uno de los paquetes que ofrece EasyFut (los más grandes tienen descuento); EasyFut los suma cuando verifica el pago. Las recargas pequeñas pueden sumarse al instante y se verifican después: si el pago no llegó, esa recarga se anula. El pago debe hacerse desde una cuenta a nombre del rentador. EasyFut puede lanzar promociones con créditos extra por tiempo limitado.",
      "Si los créditos no alcanzan para una reserva, sus canchas dejan de recibir reservas nuevas hasta que recargue. Los créditos no vencen ni se devuelven en efectivo. Un número de operación falso o reutilizado hace que la recarga se rechace y puede llevar a la suspensión de la cuenta.",
    ],
  },
  {
    titulo: "Uso correcto y sanciones",
    parrafos: [
      "No está permitido hacer reservas falsas, avisar pagos que no se hicieron, usar números de otras personas, publicar canchas que no administras, ni acosar, estafar o enviar spam en los chats.",
      "Para proteger a los demás usuarios hay límites automáticos (por ejemplo, de reservas sin pagar y de mensajes por minuto), y los rentadores o EasyFut pueden bloquear números que incumplan estas reglas.",
      `EasyFut puede suspender una cuenta por acoso, estafa, spam, faltas repetidas, pagos falsos u otro incumplimiento de estas condiciones, por 3, 7 o 30 días o sin fecha de término. Mientras dure, no puedes reservar, apuntarte a partidos ni escribir en los chats; si eres rentador, tus canchas se pausan y vuelven cuando termina. En tu cuenta verás el motivo y hasta cuándo. Para reclamar, escribe a ${EMPRESA.contactoEmail}.`,
    ],
  },
  {
    titulo: "Chats y reportes",
    parrafos: [
      "Los chats sirven para coordinar el partido. Si uno de los participantes reporta un chat, el equipo de EasyFut puede leer sus mensajes para revisarlo, cerrarlo o sancionar a quien incumplió estas condiciones.",
      "Los reportes sobre una reserva o un pago se atienden en la app: EasyFut conversa por separado con el jugador y con el rentador.",
    ],
  },
  {
    titulo: "Responsabilidad",
    parrafos: [
      "Cada rentador es responsable de la información de su cancha (precios, horarios, fotos, medios de pago), de su estado y de la atención en el local.",
      "El QR de pago que sube un rentador debe ser el QR de cobro de su propia cuenta de Yape, Plin o banco, sin enlaces. EasyFut lo revisa antes de mostrarlo y puede rechazarlo o bloquearlo, con motivo, si no cumple o si hay reclamos.",
      "EasyFut no responde por pagos enviados a un destinatario equivocado, por incumplimientos entre jugador y rentador o entre jugadores, ni por lesiones o daños ocurridos en las canchas.",
    ],
  },
  {
    titulo: "Cambios y contacto",
    parrafos: [
      "Podemos actualizar estos términos; la fecha de arriba indica la última versión. Si el cambio es importante te avisaremos en la app; si sigues usando EasyFut después del aviso, se entiende que lo aceptas.",
      `Consultas y reclamos: ${EMPRESA.contactoEmail}.`,
    ],
  },
];

export default function Terminos() {
  return (
    <PaginaLegal
      titulo="Términos y condiciones"
      actualizado="9 de diciembre de 2026"
      intro="Al usar EasyFut aceptas estas condiciones. Están escritas en lenguaje sencillo para que sepas exactamente cómo funciona."
      secciones={SECCIONES}
      otro={{ href: "/privacidad", texto: "Política de privacidad" }}
    />
  );
}
