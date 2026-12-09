/**
 * Datos de la empresa, contacto y responsable legal de EasyFut.
 * Se pueden personalizar mediante variables de entorno en producción.
 */
export const EMPRESA = {
  nombre: "EasyFut",
  responsable: process.env.NEXT_PUBLIC_EMPRESA_RESPONSABLE ?? "Jhonell Jhonny Huamani Llallico",
  ruc: process.env.NEXT_PUBLIC_EMPRESA_RUC ?? "10607895045",
  contactoEmail: process.env.NEXT_PUBLIC_SOPORTE_EMAIL ?? "easyfutinquiries@gmail.com",
  // Dirección del responsable (la pide la Ley 29733 en la política de privacidad). Vacía: no se muestra.
  domicilio: process.env.NEXT_PUBLIC_EMPRESA_DOMICILIO ?? "",
  // Banco de datos personales y su código en el Registro Nacional de la ANPD (vacío hasta inscribirlo)
  bancoDatos: "Usuarios de EasyFut",
  registroAnpd: process.env.NEXT_PUBLIC_EMPRESA_REGISTRO_ANPD ?? "",
};

/**
 * Versión de los Términos y la Privacidad. Al crear una cuenta se guarda cuál aceptó la persona
 * (en los datos de su cuenta, junto con la fecha). Cámbiala cuando cambie alguno de los dos textos.
 */
export const VERSION_LEGAL = "2026-12-09";
