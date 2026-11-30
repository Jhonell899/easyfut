# ⚽ EasyFut

**EasyFut** es una plataforma web responsive diseñada para **buscar, comparar y reservar canchas deportivas** (fútbol, futsal y más) de forma rápida desde cualquier dispositivo.

Conecta directamente a jugadores con dueños de complejos deportivos, permitiendo consultar disponibilidad en tiempo real, ver ubicaciones en el mapa y coordinar pagos sin llamadas ni esperas.

---

## ✨ Funcionalidades Principales

### Para Jugadores
- **Búsqueda inteligente y mapa interactivo:** Filtra canchas por distrito, deporte, modalidad, horario disponible y cercanía geográfica.
- **Reserva en minutos:** Separa un horario al instante y realiza el pago directo al establecimiento (Yape, Plin, transferencia/depósito o efectivo en cancha).
- **Seguimiento en vivo:** Recibe confirmaciones en tiempo real, añade el partido a tu calendario y chatea con el dueño tras confirmar la reserva.

### Para Dueños de Canchas
- **Panel de gestión:** Publica canchas con fotos, tarifas horarias flexibles, modalidades y medios de pago propios.
- **Agenda y confirmaciones en vivo:** Visualiza reservas pendientes con alertas instantáneas, historial de cumplimiento y métricas de ingresos.

---

## 🛠️ Stack Tecnológico

- **Frontend:** Next.js 15 · React 19 · TypeScript · Tailwind CSS 4
- **Mapas:** Leaflet + OpenStreetMap
- **Backend y Base de Datos:** Supabase (PostgreSQL, Autenticación y Tiempo Real)

---

## 🚀 Instalación Local

1. Instala [Node.js](https://nodejs.org) (versión 20 o superior).
2. Copia el archivo `.env.example` a `.env.local` y configura tus propias credenciales públicas del proyecto.
3. Instala las dependencias e inicia el servidor de desarrollo:

```bash
npm install
npm run dev
```

4. Abre [http://localhost:3000](http://localhost:3000) en tu navegador.

### Comandos útiles
- `npm run dev`: inicia el entorno de desarrollo.
- `npm run build`: genera la compilación de producción.
- `npm test`: ejecuta las pruebas unitarias.
