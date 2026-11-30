/**
 * Datos de la empresa, contacto y responsable legal de EasyFut.
 * Se pueden personalizar mediante variables de entorno en producción.
 */
export const EMPRESA = {
  nombre: "EasyFut",
  responsable: process.env.NEXT_PUBLIC_EMPRESA_RESPONSABLE ?? "Jhonell Jhonny Huamani Llallico",
  ruc: process.env.NEXT_PUBLIC_EMPRESA_RUC ?? "10607895045",
  contactoEmail: process.env.NEXT_PUBLIC_SOPORTE_EMAIL ?? "easyfutinquiries@gmail.com",
};
