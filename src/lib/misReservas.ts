// Antes se recordaban en el navegador los códigos de las reservas hechas aquí. Eso hacía
// que se vieran sin sesión (o con otra cuenta) en "Mis reservas". Ahora cada reserva es
// de una cuenta y se ve solo con esa cuenta: esto borra la lista vieja del navegador.
const CLAVE = "mis-reservas";

export function olvidarCodigos() {
  try {
    localStorage.removeItem(CLAVE);
  } catch {
    /* sin almacenamiento disponible: no hay nada que borrar */
  }
}
