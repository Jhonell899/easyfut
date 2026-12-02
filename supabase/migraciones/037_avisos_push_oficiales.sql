-- =============================================================================
-- 037 · Avisos push solo a los servicios oficiales (revisión con agentes ECC)
--
-- Antes se aceptaba cualquier dirección https como "dispositivo": alguien podía poner
-- la de su propio servidor y EasyFut le enviaría avisos ahí (sirve para espiar al
-- servidor). Ahora solo se aceptan los servicios de avisos de los navegadores:
--   Google (Chrome/Android), Mozilla (Firefox), Microsoft (Edge/Windows) y Apple (Safari/iPhone).
-- Se borran los dispositivos guardados que no cumplan.
--
-- Requiere la 033. Todo va en una sola transacción.
-- =============================================================================

begin;

create or replace function endpoint_push_oficial(p_endpoint text) returns boolean
language sql immutable as $$
  select coalesce(p_endpoint, '') ~ ('^https://(fcm\.googleapis\.com'
                                    || '|updates\.push\.services\.mozilla\.com'
                                    || '|[a-z0-9-]+\.notify\.windows\.com'
                                    || '|web\.push\.apple\.com'
                                    || '|[a-z0-9-]+\.push\.apple\.com)/');
$$;

delete from suscripciones_push where not endpoint_push_oficial(endpoint);
alter table suscripciones_push drop constraint if exists suscripciones_push_endpoint_oficial;
alter table suscripciones_push add constraint suscripciones_push_endpoint_oficial
  check (endpoint_push_oficial(endpoint));

-- Errores nuevos: endpoint_invalido
create or replace function guardar_suscripcion_push(p_endpoint text, p_p256dh text, p_auth text) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'sin_sesion'; end if;
  if not endpoint_push_oficial(p_endpoint) then raise exception 'endpoint_invalido'; end if;
  insert into suscripciones_push (usuario_id, endpoint, p256dh, auth_clave)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update set usuario_id = auth.uid(), p256dh = excluded.p256dh, auth_clave = excluded.auth_clave;
  delete from suscripciones_push
   where usuario_id = auth.uid()
     and id not in (select s.id from suscripciones_push s where s.usuario_id = auth.uid() order by s.created_at desc limit 10);
  return true;
end $$;
revoke execute on function guardar_suscripcion_push(text, text, text) from public, anon;
grant execute on function guardar_suscripcion_push(text, text, text) to authenticated;

comment on function endpoint_push_oficial(text) is
  'La dirección de avisos es de Google, Mozilla, Microsoft o Apple (no un servidor cualquiera).';

commit;

notify pgrst, 'reload schema';
