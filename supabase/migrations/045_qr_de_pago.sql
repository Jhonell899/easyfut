-- =============================================================================
-- 045 · QR DE PAGO: GUARDADO EN LA BASE, REVISADO POR EASYFUT Y SIN ENLACES
--
-- Antes (039) el QR del dueño era una imagen en la carpeta pública "canchas": quien
-- recibía su enlace lo podía abrir para siempre y sin cuenta, y la base solo revisaba
-- que el enlace fuera de EasyFut. Ahora:
--
-- 1. El QR se guarda DENTRO de la base (tabla qr_pagos), nunca como archivo ni enlace.
--    Nadie lee ni escribe la tabla directo: solo por las funciones de abajo.
-- 2. Filtros al subir (subir_qr_pago), en este orden:
--      · con sesión; dueño con la sesión verificada; cuenta no suspendida; celular
--        verificado; contraseña escrita en los últimos 10 minutos;
--      · máximo 5 QR por día y 30 en total por dueño, uno a la vez;
--      · la imagen tiene que ser un PNG de verdad (firma, cabecera y final, sin nada
--        pegado después), de 160 a 1200 px, casi cuadrado y de hasta 150 KB;
--      · el texto del QR (la app lo lee antes de subirlo): de 10 a 600 letras, sin
--        caracteres de control y sin nada que abra otra cosa (páginas web, teléfono,
--        SMS, correo, wifi, contactos, mapas, apps). Un QR de pago EMVCo (el estándar
--        del BCRP, empieza con 000201) tiene que traer su código de control correcto;
--      · el mismo QR no puede estar en dos cuentas.
--    Un QR subido no se cambia nunca (para cambiarlo se sube otro): queda la historia
--    para revisar reclamos.
-- 3. Aprobación: todo QR nuevo queda "pendiente" y ningún jugador lo ve hasta que un
--    admin lo aprueba (admin_qr_pagos, admin_revisar_qr). El admin también lo rechaza o
--    lo bloquea con un motivo, y nadie aprueba su propio QR.
-- 4. Quién lo ve, según su rol (ver_qr_pago, qr_pago_imagen):
--      · el jugador: solo el QR aprobado de la cancha de SU reserva, mientras la tiene
--        que pagar (pendiente, dentro del plazo, no en efectivo), con la sesión
--        verificada y sin suspensión; máximo 30 veces por hora;
--      · el dueño: solo los suyos; el admin: todos; sin cuenta: nadie.
--    La imagen va dentro de la respuesta con su hora de vencimiento (10 minutos o lo
--    que falte del plazo de pago): no hay ningún enlace que compartir. Cada vez que se
--    muestra queda anotado (qr_vistas).
-- 5. medios_pago.qr guarda "qr:<id>" de un QR del MISMO dueño (se actualiza la regla de
--    la 039) y obtener_reserva ya no entrega el QR: solo dice si hay uno aprobado.
-- 6. Los QR antiguos (enlace público) se quitan de los medios de pago: cada dueño lo
--    vuelve a subir. Sus archivos siguen en Storage → canchas (ver el final).
--
-- Requiere la 044. Se puede ejecutar más de una vez. Va en una transacción.
-- =============================================================================

begin;

-- 1. TABLAS ----------------------------------------------------------------------------
create table if not exists qr_pagos (
  id                uuid primary key default gen_random_uuid(),
  dueno_id          uuid not null references usuarios(id) on delete cascade,
  imagen            bytea not null check (octet_length(imagen) between 57 and 153600),
  ancho             int not null check (ancho between 160 and 1200),
  alto              int not null check (alto between 160 and 1200),
  huella_imagen     text not null,
  contenido         text not null check (char_length(contenido) between 10 and 600),
  huella_contenido  text not null,
  formato           text not null check (formato in ('emv', 'otro')),
  estado            text not null default 'pendiente'
                    check (estado in ('pendiente', 'aprobado', 'rechazado', 'bloqueado')),
  motivo            text check (motivo is null or char_length(motivo) <= 300),
  revisado_por      uuid references usuarios(id) on delete set null,
  revisado_en       timestamptz,
  created_at        timestamptz not null default now()
);
comment on table qr_pagos is
  'QR de pago de los dueños (045): la imagen vive aquí, sin enlaces. Solo por funciones; el jugador ve uno aprobado.';
create index if not exists qr_pagos_dueno_idx on qr_pagos (dueno_id, created_at desc);
create index if not exists qr_pagos_contenido_idx on qr_pagos (huella_contenido);
create index if not exists qr_pagos_pendientes_idx on qr_pagos (created_at) where estado = 'pendiente';
alter table qr_pagos enable row level security;
revoke all on qr_pagos from anon, authenticated;

create table if not exists qr_vistas (
  id          bigint generated always as identity primary key,
  qr_id       uuid not null references qr_pagos(id) on delete cascade,
  usuario_id  uuid not null references usuarios(id) on delete cascade,
  reserva_id  uuid references reservas(id) on delete set null,
  created_at  timestamptz not null default now()
);
comment on table qr_vistas is 'Cada vez que se mostró un QR de pago y a quién (045). Solo por funciones.';
create index if not exists qr_vistas_usuario_idx on qr_vistas (usuario_id, created_at desc);
create index if not exists qr_vistas_qr_idx on qr_vistas (qr_id);
alter table qr_vistas enable row level security;
revoke all on qr_vistas from anon, authenticated;

-- Un QR subido no se cambia: para cambiarlo se sube otro (queda la historia)
create or replace function qr_pagos_inmutable() returns trigger
language plpgsql set search_path = public as $$
begin
  if (new.dueno_id, new.imagen, new.ancho, new.alto, new.huella_imagen, new.contenido,
      new.huella_contenido, new.formato, new.created_at)
     is distinct from
     (old.dueno_id, old.imagen, old.ancho, old.alto, old.huella_imagen, old.contenido,
      old.huella_contenido, old.formato, old.created_at) then
    raise exception 'qr_inmutable';
  end if;
  return new;
end $$;
revoke execute on function qr_pagos_inmutable() from public, anon, authenticated;
drop trigger if exists qr_pagos_inmutable on qr_pagos;
create trigger qr_pagos_inmutable before update on qr_pagos
  for each row execute function qr_pagos_inmutable();

-- 2. AYUDAS (internas: nadie las llama desde la app) -----------------------------------
-- ¿Escribió su contraseña en los últimos 10 minutos? (la misma regla de guardar_medios_pago)
create or replace function clave_reciente() returns boolean
language sql stable set search_path = public as $$
  select exists (
    select 1
      from jsonb_array_elements(coalesce(auth.jwt() -> 'amr', '[]'::jsonb)) a
     where a ->> 'method' = 'password'
       and case when (a ->> 'timestamp') ~ '^[0-9]{1,12}$' then (a ->> 'timestamp')::bigint else 0 end
           > extract(epoch from now()) - 600
  );
$$;
revoke execute on function clave_reciente() from public, anon, authenticated;

-- Ancho y alto de un PNG completo; null si no es un PNG o si trae algo pegado al final.
-- Firma (8 bytes) + primer bloque IHDR de 13 bytes, y el bloque IEND justo al final.
create or replace function png_medidas(p bytea) returns int[]
language plpgsql immutable set search_path = public as $$
declare
  n       int := coalesce(octet_length(p), 0);
  v_ancho bigint;
  v_alto  bigint;
begin
  if n < 57
     or substring(p from 1 for 16) <> '\x89504e470d0a1a0a0000000d49484452'::bytea
     or substring(p from n - 11 for 12) <> '\x0000000049454e44ae426082'::bytea then
    return null;
  end if;
  v_ancho := get_byte(p, 16)::bigint * 16777216 + get_byte(p, 17) * 65536 + get_byte(p, 18) * 256 + get_byte(p, 19);
  v_alto  := get_byte(p, 20)::bigint * 16777216 + get_byte(p, 21) * 65536 + get_byte(p, 22) * 256 + get_byte(p, 23);
  if v_ancho < 1 or v_alto < 1 or v_ancho > 100000 or v_alto > 100000 then return null; end if;
  return array[v_ancho::int, v_alto::int];
end $$;
revoke execute on function png_medidas(bytea) from public, anon, authenticated;

-- Qué dice un QR: 'emv' (pago EMVCo con su CRC correcto), 'otro' (texto sin enlaces),
-- 'enlace' (abre una página, un teléfono, un correo, un wifi, una app…) o null (no sirve).
-- La misma regla está en src/lib/qrPago.ts (formatoQr) para avisar antes de subir.
create or replace function formato_qr(p text) returns text
language plpgsql immutable set search_path = public as $$
declare
  v_crc int := 65535;
  v_b   bytea;
begin
  if p is null or char_length(p) not between 10 and 600 or p ~ '[\x01-\x1F\x7F]' then
    return null;
  end if;
  if p ~* '^\s*(https?|ftps?|file|data|javascript|vbscript|intent|market|tel|sms|smsto|mms|mmsto|mailto|matmsg|geo|maps|wifi|begin|mecard|bizcard|bitcoin|ethereum|whatsapp|tg|fb|instagram|otpauth|about|blob|wss?|sip|skype|facetime|itms|itms-apps|zoommtg)\s*:'
     or p ~* '(https?://|www\.)' then
    return 'enlace';
  end if;
  if p ~ '^000201' then
    -- QR de pago EMVCo: termina en 6304 + el CRC-16/CCITT de todo lo anterior
    if p !~ '6304[0-9A-Fa-f]{4}$' then return null; end if;
    v_b := convert_to(left(p, -4), 'UTF8');
    for i in 0 .. octet_length(v_b) - 1 loop
      v_crc := v_crc # (get_byte(v_b, i) << 8);
      for j in 1 .. 8 loop
        if (v_crc & 32768) <> 0 then
          v_crc := ((v_crc << 1) # 4129) & 65535;
        else
          v_crc := (v_crc << 1) & 65535;
        end if;
      end loop;
    end loop;
    if upper(lpad(to_hex(v_crc), 4, '0')) <> upper(right(p, 4)) then return null; end if;
    return 'emv';
  end if;
  -- Otro formato: nada que parezca una dirección web
  if p ~* '(^|[\s/@])([a-z0-9-]+\.)+(com|net|org|pe|io|app|link|ly|me|co|xyz|info|site|online|top|shop|store|click|biz|ru|cn|tk|gl|gg|to)(/|\s|$)' then
    return 'enlace';
  end if;
  return 'otro';
end $$;
revoke execute on function formato_qr(text) from public, anon, authenticated;

-- Medios de pago para quien tiene una reserva: el QR nunca va como dato; solo "1" si la
-- cancha tiene uno aprobado de su mismo dueño (la imagen se pide aparte con ver_qr_pago).
create or replace function medios_para_jugador(p jsonb, p_dueno uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select case when p is null then null else
    (p - 'qr') || case when exists (
        select 1 from qr_pagos q
         where q.id = case when p ->> 'qr' ~ '^qr:[0-9a-f-]{36}$' then substring(p ->> 'qr' from 4)::uuid end
           and q.dueno_id = p_dueno
           and q.estado = 'aprobado')
      then '{"qr": "1"}'::jsonb else '{}'::jsonb end
  end;
$$;
revoke execute on function medios_para_jugador(jsonb, uuid) from public, anon, authenticated;

-- 3. SUBIR UN QR (dueño) ---------------------------------------------------------------
-- p_imagen: el PNG en base64 (la app ya lo recortó al QR); p_contenido: lo que dice el QR.
-- Devuelve su id: el dueño lo pone en sus medios de pago como "qr:<id>" y queda pendiente.
create or replace function subir_qr_pago(p_imagen text, p_contenido text) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_img       bytea;
  v_medidas   int[];
  v_contenido text := btrim(coalesce(p_contenido, ''));
  v_formato   text;
  v_huella    text;
  v_himg      text;
  v_id        uuid;
begin
  if auth.uid() is null then raise exception 'sin_sesion'; end if;
  if not es_dueno() then raise exception 'sin_permiso'; end if;
  if cuenta_suspendida(auth.uid()) then raise exception 'cuenta_suspendida'; end if;
  if not exists (select 1 from usuarios where id = auth.uid() and celular_verificado is not null) then
    raise exception 'celular_sin_verificar';
  end if;
  if not clave_reciente() then raise exception 'requiere_clave'; end if;

  -- Uno a la vez por dueño, con tope por día y en total
  perform pg_advisory_xact_lock(hashtext('qr_pago:' || auth.uid()::text));
  if (select count(*) from qr_pagos where dueno_id = auth.uid() and created_at > now() - interval '1 day') >= 5
     or (select count(*) from qr_pagos where dueno_id = auth.uid()) >= 30 then
    raise exception 'demasiados_qr';
  end if;

  -- La imagen: PNG completo y sin nada pegado, de 160 a 1200 px, casi cuadrado, hasta 150 KB
  if p_imagen is null or length(p_imagen) > 205000 then raise exception 'qr_muy_grande'; end if;
  begin
    v_img := decode(p_imagen, 'base64');
  exception when others then
    raise exception 'qr_invalido';
  end;
  if octet_length(v_img) > 153600 then raise exception 'qr_muy_grande'; end if;
  v_medidas := png_medidas(v_img);
  if v_medidas is null then raise exception 'qr_invalido'; end if;
  if v_medidas[1] not between 160 and 1200 or v_medidas[2] not between 160 and 1200
     or abs(v_medidas[1] - v_medidas[2]) * 5 > greatest(v_medidas[1], v_medidas[2]) then
    raise exception 'qr_medidas';
  end if;

  -- Lo que dice el QR
  v_formato := formato_qr(v_contenido);
  if v_formato = 'enlace' then raise exception 'qr_con_enlace'; end if;
  if v_formato is null then raise exception 'qr_contenido_invalido'; end if;
  v_huella := encode(sha256(convert_to(v_contenido, 'UTF8')), 'hex');
  v_himg := encode(sha256(v_img), 'hex');

  -- El mismo QR no puede estar en dos cuentas (candado por QR: dos dueños a la vez tampoco)
  perform pg_advisory_xact_lock(hashtext('qr_contenido:' || v_huella));
  if exists (select 1 from qr_pagos
              where huella_contenido = v_huella and dueno_id <> auth.uid() and estado <> 'rechazado') then
    raise exception 'qr_de_otra_cuenta';
  end if;
  -- El mismo que ya subió (pendiente o aprobado): se reutiliza
  select id into v_id from qr_pagos
   where dueno_id = auth.uid() and huella_contenido = v_huella and huella_imagen = v_himg
     and estado in ('pendiente', 'aprobado')
   order by created_at desc
   limit 1;
  if v_id is not null then return v_id; end if;

  insert into qr_pagos (dueno_id, imagen, ancho, alto, huella_imagen, contenido, huella_contenido, formato)
  values (auth.uid(), v_img, v_medidas[1], v_medidas[2], v_himg, v_contenido, v_huella, v_formato)
  returning id into v_id;
  return v_id;
end $$;
revoke execute on function subir_qr_pago(text, text) from public, anon;
grant execute on function subir_qr_pago(text, text) to authenticated;

-- 4. VER UN QR: el dueño los suyos y el admin todos (panel y revisión) ------------------
-- A cualquier otro le dice sin_permiso, exista o no ese QR.
create or replace function qr_pago_imagen(p_id uuid)
returns table (imagen text, contenido text, formato text, estado text, motivo text, subido_en timestamptz)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if auth.uid() is null then raise exception 'sin_sesion'; end if;
  if not (es_admin()
          or (es_dueno() and exists (select 1 from qr_pagos q where q.id = p_id and q.dueno_id = auth.uid()))) then
    raise exception 'sin_permiso';
  end if;
  return query
    select replace(encode(q.imagen, 'base64'), E'\n', ''), q.contenido, q.formato, q.estado, q.motivo, q.created_at
      from qr_pagos q
     where q.id = p_id;
end $$;
revoke execute on function qr_pago_imagen(uuid) from public, anon;
grant execute on function qr_pago_imagen(uuid) to authenticated;

-- 5. EL QR PARA PAGAR UNA RESERVA (jugador; también el dueño de la cancha y el admin) ----
-- Solo el QR aprobado de la cancha de esa reserva y, para el jugador, solo mientras la
-- tiene que pagar. Devuelve la imagen y hasta cuándo mostrarla. Cada vez queda anotada.
create or replace function ver_qr_pago(p_codigo text)
returns table (imagen text, contenido text, vence_en timestamptz)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  v            reservas%rowtype;
  q            qr_pagos%rowtype;
  v_dueno      uuid;
  v_ref        text;
  v_jugador    boolean;
  v_vence      timestamptz := now() + interval '10 minutes';
begin
  if auth.uid() is null then raise exception 'sin_sesion'; end if;
  if not sesion_verificada() then raise exception 'sesion_sin_verificar'; end if;
  select * into v from reservas r where r.codigo = upper(btrim(coalesce(p_codigo, '')));
  if not found then raise exception 'reserva_no_existe'; end if;
  select c.dueno_id, c.medios_pago ->> 'qr' into v_dueno, v_ref from canchas c where c.id = v.cancha_id;
  v_jugador := v.cliente_id is not distinct from auth.uid();
  if not (v_jugador or (v_dueno = auth.uid() and es_dueno()) or es_admin()) then
    raise exception 'sin_permiso';
  end if;

  if v_jugador then
    if cuenta_suspendida(auth.uid()) then raise exception 'cuenta_suspendida'; end if;
    -- Solo mientras la tiene que pagar: pendiente, antes del partido y de su vencimiento,
    -- no en efectivo, y sin haber avisado el pago (salvo que le falte pagar una diferencia)
    if v.estado <> 'pendiente' or v.fin <= now()
       or v.medio_pago is not distinct from 'efectivo'
       or (v.expira_en is not null and v.expira_en <= now())
       or (v.pago_avisado_en is not null
           and not (v.monto_recibido is not null and v.diferencia_avisada_en is null)) then
      raise exception 'qr_no_disponible';
    end if;
    if (select count(*) from qr_vistas x
         where x.usuario_id = auth.uid() and x.created_at > now() - interval '1 hour') >= 30 then
      raise exception 'demasiadas_vistas';
    end if;
    if v.expira_en is not null then v_vence := least(v_vence, v.expira_en); end if;
  end if;

  if v_ref is null or v_ref !~ '^qr:[0-9a-f-]{36}$' then raise exception 'qr_no_disponible'; end if;
  select * into q from qr_pagos x where x.id = substring(v_ref from 4)::uuid and x.dueno_id = v_dueno;
  if not found or q.estado <> 'aprobado' then raise exception 'qr_no_disponible'; end if;

  insert into qr_vistas (qr_id, usuario_id, reserva_id) values (q.id, auth.uid(), v.id);
  return query select replace(encode(q.imagen, 'base64'), E'\n', ''), q.contenido, v_vence;
end $$;
revoke execute on function ver_qr_pago(text) from public, anon;
grant execute on function ver_qr_pago(text) to authenticated;

-- 6. ADMIN: REVISAR LOS QR -------------------------------------------------------------
-- p_estado: pendiente (por defecto), aprobado, rechazado, bloqueado o todos. Sin la imagen
-- (se pide con qr_pago_imagen al abrir cada uno).
create or replace function admin_qr_pagos(p_estado text default 'pendiente')
returns table (id uuid, dueno_id uuid, dueno_nombre text, dueno_correo text, en_canchas text,
               estado text, formato text, contenido text, motivo text, subido_en timestamptz,
               revisado_en timestamptz, revisado_por text, vistas bigint, kb int)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not es_admin() then raise exception 'sin_permiso'; end if;
  if coalesce(p_estado, 'pendiente') not in ('pendiente', 'aprobado', 'rechazado', 'bloqueado', 'todos') then
    raise exception 'estado_invalido';
  end if;
  return query
    select q.id, q.dueno_id, u.nombre, au.email::text,
           (select string_agg(c.nombre, ', ' order by c.nombre)
              from canchas c
             where c.dueno_id = q.dueno_id and c.medios_pago ->> 'qr' = 'qr:' || q.id::text),
           q.estado, q.formato, q.contenido, q.motivo, q.created_at, q.revisado_en, r.nombre,
           (select count(*) from qr_vistas x where x.qr_id = q.id),
           (octet_length(q.imagen) / 1024)::int
      from qr_pagos q
      left join usuarios u on u.id = q.dueno_id
      left join auth.users au on au.id = q.dueno_id
      left join usuarios r on r.id = q.revisado_por
     where coalesce(p_estado, 'pendiente') = 'todos' or q.estado = coalesce(p_estado, 'pendiente')
     order by q.created_at desc
     limit 200;
end $$;
revoke execute on function admin_qr_pagos(text) from public, anon;
grant execute on function admin_qr_pagos(text) to authenticated;

-- p_decision: aprobar (pendiente o bloqueado), rechazar (pendiente) o bloquear (aprobado).
-- Rechazar y bloquear piden motivo. Nadie revisa su propio QR. Devuelve el estado nuevo.
create or replace function admin_revisar_qr(p_id uuid, p_decision text, p_motivo text default null)
returns text
language plpgsql security definer set search_path = public as $$
declare
  q        qr_pagos%rowtype;
  v_motivo text;
  v_nuevo  text;
begin
  if not es_admin() then raise exception 'sin_permiso'; end if;
  select * into q from qr_pagos where id = p_id for update;
  if not found then raise exception 'qr_no_existe'; end if;
  if q.dueno_id = auth.uid() then raise exception 'no_propio'; end if;
  v_motivo := texto_limpio(p_motivo);
  if v_motivo is not null and char_length(v_motivo) > 300 then raise exception 'motivo_largo'; end if;

  if p_decision = 'aprobar' then
    if q.estado not in ('pendiente', 'bloqueado') then raise exception 'qr_ya_revisado'; end if;
    -- Por si otro dueño subió el mismo QR a la vez
    if exists (select 1 from qr_pagos x
                where x.huella_contenido = q.huella_contenido and x.dueno_id <> q.dueno_id
                  and x.estado = 'aprobado') then
      raise exception 'qr_de_otra_cuenta';
    end if;
    v_nuevo := 'aprobado';
  elsif p_decision = 'rechazar' then
    if q.estado <> 'pendiente' then raise exception 'qr_ya_revisado'; end if;
    if v_motivo is null then raise exception 'falta_motivo'; end if;
    v_nuevo := 'rechazado';
  elsif p_decision = 'bloquear' then
    if q.estado <> 'aprobado' then raise exception 'qr_ya_revisado'; end if;
    if v_motivo is null then raise exception 'falta_motivo'; end if;
    v_nuevo := 'bloqueado';
  else
    raise exception 'decision_invalida';
  end if;

  update qr_pagos
     set estado = v_nuevo, motivo = v_motivo, revisado_por = auth.uid(), revisado_en = now()
   where id = q.id;
  return v_nuevo;
end $$;
revoke execute on function admin_revisar_qr(uuid, text, text) from public, anon;
grant execute on function admin_revisar_qr(uuid, text, text) to authenticated;

-- 7. MEDIOS DE PAGO: EL QR ES "qr:<id>" DE UN QR DEL MISMO DUEÑO (actualiza la 039) -----
create or replace function validar_fotos_y_pagos() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  -- Archivo público del bucket canchas (sirve con el dominio de Supabase o uno propio)
  v_archivo constant text := '^https://[A-Za-z0-9.-]+/storage/v1/object/public/canchas/[A-Za-z0-9/_.%-]+$';
  v_fotos_antes  text[] := '{}';
  v_pagos_antes  jsonb;
  v_foto  text;
  v_clave text;
  v_valor jsonb;
begin
  if tg_op = 'UPDATE' then
    v_fotos_antes := coalesce(old.fotos, '{}');
    v_pagos_antes := old.medios_pago;
  end if;

  if tg_op = 'INSERT' or new.fotos is distinct from v_fotos_antes then
    if coalesce(cardinality(new.fotos), 0) > 10 then
      raise exception 'fotos_invalidas';
    end if;
    foreach v_foto in array coalesce(new.fotos, '{}') loop
      -- Las que ya estaban se respetan; solo se revisan las nuevas
      if v_foto is null
         or (not (v_foto = any (v_fotos_antes)) and (length(v_foto) > 400 or v_foto !~ v_archivo)) then
        raise exception 'fotos_invalidas';
      end if;
    end loop;
  end if;

  if tg_op = 'INSERT' or new.medios_pago is distinct from v_pagos_antes then
    if jsonb_typeof(coalesce(new.medios_pago, '{}'::jsonb)) <> 'object' then
      raise exception 'pagos_invalidos';
    end if;
    for v_clave, v_valor in select e.key, e.value from jsonb_each(coalesce(new.medios_pago, '{}'::jsonb)) e loop
      if v_clave not in ('yape', 'plin', 'titular', 'banco', 'cuenta', 'cci', 'qr', 'efectivo', 'deposito')
         or jsonb_typeof(v_valor) <> 'string'
         or length(v_valor #>> '{}') > 200 then
        raise exception 'pagos_invalidos';
      end if;
    end loop;
    -- 045: el QR nuevo es "qr:<id>" de un QR de este mismo dueño, pendiente o aprobado
    -- (por eso esta función lee qr_pagos con security definer)
    if coalesce(new.medios_pago ->> 'qr', '') <> ''
       and (new.medios_pago ->> 'qr') is distinct from (v_pagos_antes ->> 'qr')
       and not exists (
         select 1 from qr_pagos q
          where q.id = case when new.medios_pago ->> 'qr' ~ '^qr:[0-9a-f-]{36}$'
                            then substring(new.medios_pago ->> 'qr' from 4)::uuid end
            and q.dueno_id = new.dueno_id
            and q.estado in ('pendiente', 'aprobado')) then
      raise exception 'pagos_invalidos';
    end if;
  end if;
  return new;
end $$;
revoke execute on function validar_fotos_y_pagos() from public, anon, authenticated;

-- 8. LA RESERVA YA NO ENTREGA EL QR: SOLO SI HAY UNO APROBADO (actualiza la 038) --------
create or replace function obtener_reserva(p_codigo text)
returns table (codigo text, estado text, inicio timestamptz, fin timestamptz,
               monto numeric, cancha_nombre text, direccion text, expira_en timestamptz,
               cancha_id uuid, cancha_slug text, nombre_cliente text,
               medios_pago jsonb, dueno_nombre text, dueno_celular text, pago_avisado_en timestamptz,
               medios_pago_cambiado_en timestamptz, politica_cancelacion text, medio_pago text,
               pagado_en timestamptz, cancelada_por text, motivo_cancelacion text,
               devolucion_monto numeric, devolucion_vence_en timestamptz, devuelta_en timestamptz,
               devolucion_reclamada_en timestamptz, es_parte boolean, soy_jugador boolean, falta_estado text,
               -- 038
               operacion_pago text, responder_antes timestamptz, rechazo_en timestamptz, reclamo_en timestamptz,
               reclamo_nota text, rechazo_mantenido_en timestamptz, monto_recibido numeric,
               diferencia_avisada_en timestamptz, pago_tardio text, pago_tardio_en timestamptz,
               pago_rechazado_en timestamptz, devolucion_motivo text)
language sql stable security definer set search_path = public as $$
  select r.codigo, r.estado, r.inicio, r.fin, r.monto,
         c.nombre, c.direccion, r.expira_en,
         c.id, c.slug,
         case when x.parte then r.nombre_cliente end,
         case when x.parte then medios_para_jugador(c.medios_pago, c.dueno_id) end,
         p.nombre,
         case when x.parte and r.estado = 'confirmada' then coalesce(p.celular_verificado, p.celular) end,
         r.pago_avisado_en,
         c.medios_pago_cambiado_en, c.politica_cancelacion, r.medio_pago,
         r.pagado_en, r.cancelada_por,
         case when x.parte then r.motivo_cancelacion end,
         case when x.parte then d.monto end,
         case when x.parte then d.vence_en end,
         case when x.parte then d.devuelta_en end,
         case when x.parte then d.reclamada_en end,
         x.parte,
         coalesce(auth.uid() is not null and r.cliente_id = auth.uid(), false),
         case when x.parte then (
           select case when f.anulada_en is not null then 'anulada'
                       when f.resuelta_en is not null then 'resuelta'
                       when f.en_disputa then 'en_disputa'
                       else 'vigente' end
             from faltas f where f.reserva_id = r.id) end,
         case when x.parte then r.operacion_pago end,
         case when x.parte then r.responder_antes end,
         case when x.parte then r.rechazo_en end,
         case when x.parte then r.reclamo_en end,
         case when x.parte then r.reclamo_nota end,
         case when x.parte then r.rechazo_mantenido_en end,
         case when x.parte then r.monto_recibido end,
         case when x.parte then r.diferencia_avisada_en end,
         case when x.parte then r.pago_tardio end,
         case when x.parte then r.pago_tardio_en end,
         case when x.parte then r.pago_rechazado_en end,
         case when x.parte then d.motivo end
  from reservas r
  join canchas c on c.id = r.cancha_id
  left join usuarios p on p.id = c.dueno_id
  left join devoluciones d on d.reserva_id = r.id
  cross join lateral (
    select coalesce(auth.uid() is not null
                    and (r.cliente_id = auth.uid() or c.dueno_id = auth.uid() or es_admin()), false) as parte
  ) x
  where r.codigo = upper(trim(p_codigo));
$$;
revoke execute on function obtener_reserva(text) from public;
grant execute on function obtener_reserva(text) to anon, authenticated;

-- 9. LOS QR ANTIGUOS (enlace público) SE QUITAN: cada dueño lo vuelve a subir ----------
update canchas
   set medios_pago = medios_pago - 'qr'
 where coalesce(medios_pago ->> 'qr', '') <> ''
   and (medios_pago ->> 'qr') !~ '^qr:[0-9a-f-]{36}$';

commit;

-- Después: los archivos de los QR antiguos siguen en Supabase → Storage → canchas, pero
-- la app ya no se los entrega a nadie. Para encontrarlos y borrarlos a mano:
--   select distinct antes ->> 'qr' as archivo
--     from historial_medios_pago
--    where antes ->> 'qr' like 'http%';
