# 🧭 Cómo trabajar con git y GitHub

Una forma simple de no perder nada y saber siempre qué cambió.

## Las ramas

| Rama | Para qué |
|---|---|
| `main` | La versión que funciona. Lo que se publica. |
| `mejora/nombre` | Algo nuevo. Ej.: `mejora/reseñas`, `mejora/pwa` |
| `arreglo/nombre` | Corregir un error. Ej.: `arreglo/hora-reserva` |

## El paso a paso de cada cambio

1. **Anota la idea** en GitHub → pestaña **Issues → New issue** (elige *Mejora* o *Error*).
2. **Crea una rama** desde `main`:

   ```bash
   git checkout main
   git pull
   git checkout -b mejora/nombre-corto
   ```

3. **Trabaja y guarda** cada avance:

   ```bash
   git add -A
   git commit -m "Agrega el botón de compartir reserva"
   ```

4. **Sube la rama** a GitHub:

   ```bash
   git push -u origin mejora/nombre-corto
   ```

5. En GitHub aparecerá **"Compare & pull request"** → créalo, revisa los cambios y pulsa **Merge**.
   Escribe `Cierra #12` en la descripción para que se cierre el issue 12 automáticamente.
6. **Vuelve a `main`** y actualízala:

   ```bash
   git checkout main
   git pull
   ```

> Para cambios muy pequeños también puedes hacer commit directo en `main`.

## Revisión automática

Cada vez que subes código, GitHub comprueba solo que no haya errores y que la app compile
(pestaña **Actions** del repositorio). Un ✅ verde significa que todo está bien; una ❌ roja,
que algo se rompió. Puedes hacer la misma revisión en tu computadora antes de subir:

```bash
npm run verificar
```

## Cómo escribir los commits

En español, en presente y diciendo **qué** cambia:

- ✅ `Agrega filtro por distrito en el inicio`
- ✅ `Corrige el precio cuando la reserva dura 90 minutos`
- ❌ `cambios`, `arreglos`, `asdf`

## Versiones

Cuando juntes varias mejoras que funcionan, marca una versión:

```bash
git tag -a v0.2.0 -m "Reseñas y filtro por distrito"
git push origin v0.2.0
```

- `v0.1.0 → v0.2.0`: mejoras nuevas
- `v0.2.0 → v0.2.1`: solo arreglos
- `v1.0.0`: cuando EasyFut se lance al público

Luego en GitHub → **Releases → Draft a new release** puedes escribir qué trae cada versión.

## Organizar las tareas en GitHub (opcional)

En tu repositorio → **Projects → New project → Board**. Tendrás columnas
*Por hacer · En progreso · Listo* y puedes arrastrar ahí tus issues.

## Nunca subas

- Ningún archivo `.env` (`.env`, `.env.local`, `.env.development.local`, `.env.production`…):
  `.gitignore` los excluye todos menos `.env.example`, que va **sin valores**.
- Tokens o contraseñas dentro del código o de las migraciones.

### Qué clave va en cada lado

- `NEXT_PUBLIC_…` llega al navegador de todos: aquí solo van la dirección de Supabase, la clave
  **publicable** (`sb_publishable_…`) y la clave pública VAPID.
- Sin `NEXT_PUBLIC_` (`VAPID_PRIVATE_KEY`, `PUSH_CLAVE`) solo las lee el servidor. Nunca les pongas
  ese prefijo.
- La clave **secreta** de Supabase (`sb_secret_…` o `service_role`) **no va en ningún `.env`** de
  la app: se salta todas las reglas de seguridad de la base.
- `.env.development.local` apunta a la base de prueba (testfut) y es la que usa `npm run dev`.
  `.env.local` apunta a producción y la usan `npm run build` y `npm start` en tu computadora.
- En Vercel las claves se ponen en Settings → Environment Variables, nunca en el repositorio.
- Si una clave se sube por error: cámbiala en Supabase o Vercel (rota la clave) aunque borres el
  archivo, porque queda en el historial de GitHub.
