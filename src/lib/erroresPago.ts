// Errores de la base sobre el pago de una reserva → mensaje claro para quien lo ve.
// Sin imports: se prueba directo con node (tests/erroresPago.test.ts).

type Quien = "jugador" | "dueno" | "admin";
type Texto = string | Partial<Record<Quien, string>> & { otro: string };

// Primero los códigos propios (se buscan dentro del mensaje), en este orden
const CODIGOS: [string, Texto][] = [
  ["reserva_no_existe", "No encontramos esa reserva. Revisa el código."],
  [
    "reserva_vencida",
    {
      jugador: "El plazo ya venció. Recarga la página para ver en qué quedó tu reserva.",
      dueno: "Esa reserva ya venció. Recarga la página para ver en qué quedó.",
      otro: "Esa reserva ya venció.",
    },
  ],
  ["operacion_invalida", "Escribe el número de operación tal como aparece en tu constancia (4 a 20 letras o números)."],
  ["falta_prueba", "Escribe tu número de operación o cuéntale al dueño cómo pagaste."],
  ["falta_operacion", "Como avisas tarde, escribe el número de operación de tu Yape, Plin o transferencia."],
  ["ya_deshecho", "Ya deshiciste un «No me llegó» en esta reserva: ahora confirma el pago o espera al jugador."],
  ["devolucion_ya_cerrada", "La devolución de esta reserva ya se cerró por otro monto: arréglalo directo con el dueño."],
  ["cuenta_suspendida", "Tu cuenta está suspendida. Escríbele a EasyFut."],
  ["texto_invalido", "Tu mensaje puede tener hasta 300 caracteres."],
  ["esperando_diferencia", "Primero espera a que el jugador pague la diferencia (o que venza su plazo)."],
  ["ya_en_easyfut", "EasyFut ya está revisando este pago."],
  ["monto_invalido", "Escribe cuánto te llegó: más de S/ 0 y menos que el total. Si llegó todo, confirma el pago."],
  ["usar_no_me_llego", "El jugador avisó que pagó: usa «No me llegó» o confirma el pago."],
  ["usar_cancelar_reserva", "Esta reserva ya está confirmada: cancélala con «Cancelar reserva»."],
  ["cambio_no_permitido", "Ese cambio no está permitido. Recarga la página."],
  ["no_aplica", "La reserva cambió y ya no se puede hacer esto. Recarga la página."],
  [
    "sin_permiso",
    {
      jugador: "Ingresa con la cuenta con la que hiciste esta reserva.",
      dueno: "No tienes permiso para esto. Vuelve a ingresar.",
      admin: "Tu cuenta no es administradora (o falta verificar este dispositivo).",
      otro: "No tienes permiso para esto.",
    },
  ],
  [
    "sin_sesion",
    { jugador: "Ingresa a tu cuenta para continuar.", otro: "Tu sesión venció. Vuelve a ingresar." },
  ],
];

const GENERICOS: [RegExp, Texto][] = [
  [/JWT|permission denied|not authorized/i, { jugador: "Ingresa a tu cuenta para continuar.", otro: "Tu sesión venció. Vuelve a ingresar." }],
  // Al admin se le dice qué falta; a los demás, sin detalles técnicos
  [
    /Could not find the function|does not exist|schema cache|PGRST202/i,
    { admin: "Falta ejecutar la migración 038 en Supabase.", otro: "Esta opción todavía no está disponible. Inténtalo más tarde." },
  ],
  [/Failed to fetch|NetworkError|network|fetch failed/i, "Sin conexión. Revisa tu internet e inténtalo de nuevo."],
];

function elegir(t: Texto, quien: Quien): string {
  return typeof t === "string" ? t : (t[quien] ?? t.otro);
}

export function mensajeErrorPago(
  mensaje: string | null | undefined,
  quien: Quien,
  porDefecto = "No se pudo completar. Inténtalo de nuevo."
): string {
  const m = mensaje ?? "";
  // "Could not find the function public.rechazar_pago(...)" no es un código: va a los genéricos
  if (!/Could not find the function/i.test(m)) {
    for (const [codigo, texto] of CODIGOS) if (m.includes(codigo)) return elegir(texto, quien);
  }
  for (const [patron, texto] of GENERICOS) if (patron.test(m)) return elegir(texto, quien);
  return porDefecto;
}
