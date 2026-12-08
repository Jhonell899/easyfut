# ⚽ EasyFut

**EasyFut** es una plataforma web responsive diseñada para **buscar, comparar y reservar canchas deportivas** (fútbol, futsal y más) de forma rápida desde cualquier dispositivo.

Conecta directamente a jugadores con dueños de complejos deportivos, permitiendo consultar disponibilidad en tiempo real, ver ubicaciones en el mapa y coordinar pagos sin llamadas ni esperas.

---

## ✨ Funcionalidades principales

### Para jugadores
- **Búsqueda y mapa interactivo:** filtra canchas por distrito, deporte, modalidad, horario libre y cercanía, en lista o en el mapa.
- **Reserva en minutos:** separa un horario al instante y paga directo al establecimiento (Yape, Plin, transferencia, depósito o efectivo en la cancha).
- **Seguimiento en vivo:** confirmaciones y avisos en tiempo real, el partido en tu calendario y chat con el dueño tras confirmar.
- **«Falta un jugador»:** súmate a partidos donde falta gente, con un chat privado entre jugadores.

### Para dueños de canchas
- **Panel de gestión:** publica canchas con fotos, tarifas por horario, modalidades y medios de pago propios.
- **Agenda y confirmaciones en vivo:** reservas por confirmar con alertas al instante, historial de cumplimiento e ingresos con sus métricas (ticket promedio, hora más pedida, tasa de éxito).

---

## 🛠️ Tecnología

- **Frontend:** Next.js 15 · React 19 · TypeScript · Tailwind CSS 4
- **Mapas:** Leaflet + OpenStreetMap
- **Backend y base de datos:** Supabase (PostgreSQL, cuentas, fotos y tiempo real)

---

## 📁 Cómo está organizado

```
easyfut/
├── src/
│   ├── app/                 ← Páginas (cada carpeta = una dirección de la web)
│   │   ├── page.tsx           /               Inicio: lista de canchas
│   │   ├── c/[slug]/          /c/olivos-arena Detalle de una cancha y reserva
│   │   ├── r/[codigo]/        /r/AB12CD34     Pago y estado de una reserva
│   │   ├── reservas/          /reservas       Mis reservas
│   │   ├── chat/[id]/         /chat/…         Chat dueño–jugador (uno por pareja, se abre al confirmar el pago)
│   │   ├── ingresar/          /ingresar       Iniciar sesión
│   │   ├── registro/          /registro       Crear cuenta (código por correo)
│   │   ├── publicar/          /publicar       Página para dueños de canchas
│   │   ├── panel/             /panel          Panel del rentador (dueño)
│   │   │   ├── agenda/          /panel/agenda Agenda del día de todas las canchas
│   │   │   ├── nueva/           /panel/nueva  Asistente para publicar cancha
│   │   │   └── c/[id]/          /panel/c/…    Gestionar una cancha
│   │   ├── admin/             /admin          Administración de EasyFut
│   │   └── auth/              (rutas internas de inicio de sesión)
│   │
│   ├── components/          ← Piezas de pantalla reutilizables
│   │   ├── (raíz)             Las que ve el jugador: tarjetas, reservar, pago…
│   │   ├── panel/             Las del rentador: asistente, horarios, reservas…
│   │   └── admin/             Las del administrador
│   │
│   └── lib/                 ← Lógica sin pantalla: horarios, ubicación, Supabase…
│
├── supabase/
│   ├── migraciones/         ← Cambios de la base de datos, en orden (ver docs/migraciones.md)
│   │   └── pausadas/          Migraciones que NO se deben ejecutar todavía
│   ├── migrations/          ← Copia idéntica de cada migración (la usa la CI)
│   ├── pruebas/             ← Prueba completa (flujo_completo.sql) y revisar_produccion.sql
│   ├── plantillas/          ← Correo de código de registro
│   └── datos_de_ejemplo.sql ← 3 canchas de prueba
│
├── scripts/
│   ├── respaldo.ps1         ← Respaldo de la base de producción (ver docs/respaldos.md)
│   ├── ci/                  ← Lo que corre GitHub Actions en cada subida (ver docs/ci-cd.md)
│   └── cd/                  ← Revisión de cada despliegue de Vercel
│
├── e2e/                     ← Prueba de la app completa en un navegador (solo en la CI)
│
├── docs/                    ← Guías (léelas cuando las necesites)
│   ├── migraciones.md         Qué migración hace qué y cuáles ya se ejecutaron
│   ├── diseno.md              Sistema de diseño: colores, componentes y hooks de React
│   ├── como-trabajar.md       Ramas, commits y versiones: paso a paso
│   ├── ci-cd.md               Qué revisa GitHub en cada subida y cómo se publica
│   ├── pendientes.md          Lista de mejoras por hacer
│   ├── respaldos.md           Respaldo de la base: reglas, cómo hacerlo y cómo restaurar
│   └── whatsapp-meta.md       (En pausa) Código por WhatsApp con Meta
│
└── .github/                 ← Plantillas para anotar ideas y errores en GitHub
```

---

## 🚀 Ejecutar en tu computadora

1. Instala [Node.js](https://nodejs.org) (versión 20 o más nueva).
2. Copia `.env.example` como `.env.local` y pon la URL y la clave pública de tu proyecto de Supabase
   (*Supabase → Project Settings → API*). **`.env.local` nunca se sube a GitHub.**
3. En la carpeta del proyecto:

   ```bash
   npm install
   npm run dev
   ```

4. Abre <http://localhost:3000>.

### Comandos útiles
- `npm run dev`: inicia el entorno de desarrollo.
- `npm run build`: genera la compilación de producción.
- `npm test`: ejecuta las pruebas unitarias.
- `npm run revisar`: revisa los tipos de TypeScript.

---

## 🗄️ Base de datos (Supabase)

Las migraciones se ejecutan **a mano, una por una y en orden**, en
*Supabase → SQL Editor → New query → pegar → Run*.
El estado de cada una está en **[docs/migraciones.md](docs/migraciones.md)**.
Los respaldos de la base y sus reglas están en **[docs/respaldos.md](docs/respaldos.md)**.

---

## 👥 Tipos de cuenta

| Cuenta | Qué puede hacer |
|---|---|
| **Jugador** | Buscar canchas (sin cuenta); con cuenta, reservar, pagar, chatear con el dueño y apuntarse a «Falta un jugador» |
| **Rentador** (*dueño*) | Publicar canchas, horarios, precios, fotos y medios de pago; confirmar pagos; publicar «Falta un jugador»; bloquear clientes |
| **Administrador** | Gestionar todas las canchas; ver cuentas, actividad y reportes; resolver pagos en disputa; sancionar cuentas |

### 🔑 Cuentas de prueba

Las cuentas de prueba **no se escriben en el repositorio**: sus contraseñas se comparten
por un canal privado. Para crear una: Supabase → Authentication → Users → *Add user* →
*Create new user* (con *Auto Confirm User*). Nunca des permisos de administrador a una
cuenta de prueba.

---

## 🧭 Cómo trabajar

Resumen (detalle en **[docs/como-trabajar.md](docs/como-trabajar.md)**):

- `main` = la versión que funciona.
- Cada subida pasa por la CI (tipos, pruebas, build, una base de datos desechable con todas
  las migraciones y la app completa en un navegador) y cada despliegue se revisa solo (CD):
  **[docs/ci-cd.md](docs/ci-cd.md)**.
- Cada mejora en su propia rama: `mejora/nombre`, `arreglo/nombre`.
- Ideas y errores se anotan como **Issues** en GitHub.
