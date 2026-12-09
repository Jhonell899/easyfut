-- =============================================================================
-- ¿QUÉ MIGRACIONES TIENE ESTA BASE? (solo lee: se puede correr en PRODUCCIÓN)
--
-- No crea, no cambia y no borra nada. Busca una pieza que crea cada migración
-- (de la 025 a la 047) y dice si está o no.
--
-- Pégalo en Supabase → SQL Editor → Run. Sale una tabla:
--   ✅ = ya está     ⏳ = falta ejecutarla
-- Las migraciones van en orden: ejecuta desde la primera ⏳ hacia abajo.
-- =============================================================================

select m.numero as migracion,
       m.archivo,
       case when m.existe then '✅ ya está' else '⏳ falta' end as estado,
       m.pieza as se_reviso
  from (values
    ('025', '025_aprobar_con_enlace.sql',              'tabla aprobaciones_ingreso',      to_regclass('public.aprobaciones_ingreso') is not null),
    ('026', '026_verificacion_en_la_base.sql',         'tabla sesiones_verificadas',      to_regclass('public.sesiones_verificadas') is not null),
    ('027', '027_recargas_automaticas.sql',            'tabla secretos_easyfut',          to_regclass('public.secretos_easyfut') is not null),
    ('028', '028_whatsapp_lo_confirma_el_dueno.sql',   'columna reservas.whatsapp_cliente',
       exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = 'reservas' and column_name = 'whatsapp_cliente')),
    ('029', '029_efectivo_con_codigo_y_faltas.sql',    'tabla faltas',                    to_regclass('public.faltas') is not null),
    ('030', '030_cierres_y_devoluciones.sql',          'tabla devoluciones',              to_regclass('public.devoluciones') is not null),
    ('031', '031_reportes_dueno_y_jugador.sql',        'tabla casos',                     to_regclass('public.casos') is not null),
    ('032', '032_paquetes_de_creditos.sql',            'tabla paquetes_creditos',         to_regclass('public.paquetes_creditos') is not null),
    ('033', '033_recargas_seguras_y_avisos.sql',       'tabla bitacora_dinero',           to_regclass('public.bitacora_dinero') is not null),
    ('034', '034_proteger_reservas_y_privacidad.sql',  'función contactos_de_reservas',
       exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname = 'public' and p.proname = 'contactos_de_reservas')),
    ('035', '035_correcciones_revision.sql',           'columna reservas.creada_por_dueno',
       exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = 'reservas' and column_name = 'creada_por_dueno')),
    ('036', '036_correcciones_segunda_revision.sql',   'columna faltas.resuelta_en',
       exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = 'faltas' and column_name = 'resuelta_en')),
    ('037', '037_avisos_push_oficiales.sql',           'función endpoint_push_oficial',
       exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname = 'public' and p.proname = 'endpoint_push_oficial')),
    ('038', '038_pago_completo.sql',                   'columna reservas.operacion_pago',
       exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = 'reservas' and column_name = 'operacion_pago')),
    ('039', '039_seguridad_datos_pago.sql',            'columna canchas.medios_activos',
       exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = 'canchas' and column_name = 'medios_activos')),
    ('040', '040_celular_con_sms.sql',                 'columna ajustes_easyfut.sms_activo',
       exists (select 1 from information_schema.columns
                where table_schema = 'public' and table_name = 'ajustes_easyfut' and column_name = 'sms_activo')),
    ('041', '041_vista_cuentas.sql',                   'vista vistas.cuentas',            to_regclass('vistas.cuentas') is not null),
    ('042', '042_actividad_admin.sql',                 'función admin_actividad',         to_regproc('public.admin_actividad') is not null),
    ('043', '043_buscan_jugador.sql',                  'tabla alertas_jugador',           to_regclass('public.alertas_jugador') is not null),
    ('044', '044_sanciones.sql',                       'tabla sanciones',                 to_regclass('public.sanciones') is not null),
    ('045', '045_qr_de_pago.sql',                      'tabla qr_pagos',                  to_regclass('public.qr_pagos') is not null),
    ('046', '046_confirmar_clave.sql',                 'función confirmar_clave',         to_regproc('public.confirmar_clave') is not null),
    ('047', '047_cambios_pago_por_revisar.sql',        'función admin_revisar_cambios_pago', to_regproc('public.admin_revisar_cambios_pago') is not null)
  ) as m(numero, archivo, pieza, existe)
 order by m.numero;
