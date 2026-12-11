-- =========================================================
-- PWA-Control · Pruebas de seguridad (RLS, triggers y revisión de OT)
-- =========================================================
-- Cómo usarlo: pegar en el editor SQL de Supabase y ejecutar.
-- Crea 2 coordinadores y 2 auxiliares DE PRUEBA, hace cosas permitidas
-- y prohibidas como cada uno, y al final lanza un error a propósito con
-- el resultado: así TODO se deshace y no queda ningún dato de prueba.
-- El mensaje debe decir "N de N correctas".
-- Resultado al crear el esquema (11/12/2026): 34 de 34 correctas.
-- Con la migración 20261211000003 (coordinador desactivado): 37 de 37.
-- Con la migración 20261211000004 (descuadre siempre con monto): 38 de 38.
-- Con la migración 20261211000005 (avisos al coordinador): 43 de 43.
-- Con la migración 20261211000006 (gestión de auxiliares): 45 de 45.
-- Con la migración 20261211000008 (mensajes y celulares): 49 de 49 (y 4 de 4 en el bloque de abajo).
-- =========================================================
do $prueba$
declare
  cv_a uuid := gen_random_uuid(); cv_b uuid := gen_random_uuid();
  av1 uuid := gen_random_uuid();  av2 uuid := gen_random_uuid();
  s1 uuid := gen_random_uuid(); o1 uuid := gen_random_uuid(); o2 uuid := gen_random_uuid();
  t text[]; usuario uuid; q text; ok boolean; detalle text;
  resultado text := ''; fallos int := 0; total int := 0;
  -- [nombre, usuario, tipo, sql]  tipo: 'bool' = debe devolver true · 'falla' = debe dar error
  -- usuario 'sistema' = un paso de preparación que corre como administrador de la base
  pruebas text[] := array[
    array['01 AV registra turno; se le asigna a él aunque mande otro dueño','av1','bool',
      $$with i as (insert into public.shifts(id,auxiliary_id,shift_date,station_code,shift_type,result,difference_type,amount_cents)
        values (':s1',':av2',current_date-1,'RE','fijo','no_cuadrada','faltante',1000) returning auxiliary_id)
        select auxiliary_id = ':av1' from i$$],
    array['02 AV crea OT pidiendo "validada": nace pendiente','av1','bool',
      $$with i as (insert into public.work_orders(id,number,ot_date,shift_id,incident_type,difference_type,amount_cents,reason,status)
        values (':o1','OT-1001',current_date-1,':s1','otro','faltante',1000,'prueba','validada') returning status)
        select status = 'pendiente' from i$$],
    array['03 AV NO puede cambiar el estado de su OT','av1','falla',
      $$update public.work_orders set status='validada' where id=':o1'$$],
    array['04 AV edita OT pendiente con la versión correcta (versión sube a 2)','av1','bool',
      $$with u as (update public.work_orders set amount_cents=900 where id=':o1' and version=1 returning version)
        select coalesce((select version from u),0) = 2$$],
    array['05 Edición con versión vieja = conflicto (0 filas)','av1','bool',
      $$with u as (update public.work_orders set amount_cents=800 where id=':o1' and version=1 returning 1)
        select count(*) = 0 from u$$],
    array['06 AV NO puede borrar una OT','av1','falla', $$delete from public.work_orders where id=':o1'$$],
    array['07 Fecha futura rechazada','av1','falla',
      $$insert into public.shifts(id,shift_date,station_code,shift_type,result) values (gen_random_uuid(),current_date+5,'RE','fijo','cuadrada')$$],
    array['08 Descuadre sin monto rechazado','av1','falla',
      $$insert into public.shifts(id,shift_date,station_code,shift_type,result) values (gen_random_uuid(),current_date-1,'RE','fijo','no_cuadrada')$$],
    array['09 AV NO puede escribir en la auditoría','av1','falla',
      $$insert into public.audit_log(entity,entity_id,auxiliary_id,action) values ('shift',':s1',':av1','x')$$],
    array['10 Otro AV NO ve el turno ajeno','av2','bool', $$select count(*)=0 from public.shifts where id=':s1'$$],
    array['11 Otro AV NO ve la auditoría ajena','av2','bool', $$select count(*)=0 from public.audit_log where entity_id=':o1'$$],
    array['12 Coordinador de otro equipo NO ve el turno','cv_b','bool', $$select count(*)=0 from public.shifts where id=':s1'$$],
    array['13 Coordinador de otro equipo NO puede revisar la OT','cv_b','falla',
      $$select public.review_work_order(':o1','validada','x',2)$$],
    array['14 Coordinador NO registra turnos','cv_b','falla',
      $$insert into public.shifts(id,shift_date,station_code,shift_type,result) values (gen_random_uuid(),current_date-1,'RE','fijo','cuadrada')$$],
    array['15 Su coordinador SÍ ve el turno','cv_a','bool', $$select count(*)=1 from public.shifts where id=':s1'$$],
    array['16 Coordinador NO puede cambiar el estado sin la función (0 filas)','cv_a','bool',
      $$with u as (update public.work_orders set status='validada' where id=':o1' returning 1) select count(*)=0 from u$$],
    array['17 Revisión con versión vieja = conflicto','cv_a','falla',
      $$select public.review_work_order(':o1','validada','x',1)$$],
    array['18 Coordinador corrige monto y valida','cv_a','bool',
      $$select (r).status='validada' and (r).corrected and (r).amount_cents=850
        from (select public.review_work_order(':o1','validada','Monto real 8,50',2,'{"amount_cents":850}') r) x$$],
    array['19 AV recibe la notificación "corregida"','av1','bool',
      $$select count(*)=1 from public.notifications where work_order_id=':o1' and kind='corregida'
        and message like 'Tu OT OT-1001 ha sido corregida%' and actor_id=':cv_a'$$],
    array['20 Auditoría guarda antes/después, estado y comentario','av1','bool',
      $$select count(*)=1 from public.audit_log where entity_id=':o1' and action='corregida'
        and changes->'amount_cents'->>'antes'='900' and changes->'amount_cents'->>'despues'='850'
        and old_status='pendiente' and new_status='validada' and comment='Monto real 8,50' and actor_id=':cv_a'$$],
    array['21 AV NO edita una OT ya revisada','av1','falla', $$update public.work_orders set reason='otro' where id=':o1'$$],
    array['22 AV NO edita un turno con OT revisada','av1','falla', $$update public.shifts set observation='x' where id=':s1'$$],
    array['23 AV ve a su coordinador pero no a otro auxiliar','av1','bool',
      $$select (select count(*) from public.profiles where id=':cv_a')=1 and (select count(*) from public.profiles where id=':av2')=0$$],
    array['24 AV marca la notificación como leída','av1','bool',
      $$with u as (update public.notifications set read_at=now() where recipient_id=':av1' returning 1) select count(*)=1 from u$$],
    array['25 AV NO cambia el texto de la notificación','av1','falla', $$update public.notifications set message='x' where recipient_id=':av1'$$],
    array['26 AV NO borra notificaciones','av1','falla', $$delete from public.notifications where recipient_id=':av1'$$],
    array['27 Coordinador agrega solo una observación','cv_a','bool',
      $$select (r).status='validada' from (select public.review_work_order(':o1','validada','Revisar depósito',3) r) x$$],
    array['28 ...y el AV recibe "observación"','av1','bool',
      $$select count(*)=1 from public.notifications where work_order_id=':o1' and kind='comentario'$$],
    array['29 AV anula una OT pendiente con motivo','av1','bool',
      $$with i as (insert into public.work_orders(id,number,ot_date,incident_type,difference_type,amount_cents,reason)
          values (':o2','OT-1002',current_date-1,'otro','sobrante',100,'prueba') returning 1)
        select count(*)=1 from i$$],
    array['30 ...anulación con motivo','av1','bool',
      $$with u as (update public.work_orders set state='anulado', void_reason='Registrada por error' where id=':o2' returning 1) select count(*)=1 from u$$],
    array['31 Un registro anulado ya no se modifica','av1','falla', $$update public.work_orders set reason='x' where id=':o2'$$],
    array['32 Sin sesión (anon) no se ve nada','anon','falla', $$select count(*) from public.shifts$$],
    array['33 Coordinador NO ve notificaciones del AV','cv_a','bool', $$select count(*)=0 from public.notifications where recipient_id=':av1'$$],
    array['34 La app NO puede llamar funciones internas','av1','falla', $$select public.jsonb_diff('{}','{}')$$],
    -- Coordinador desactivado con la sesión todavía abierta (desde 20261211000003)
    array['35 (sistema) Se desactiva al coordinador A','sistema','bool',
      $$with u as (update public.profiles set active=false where id=':cv_a' returning 1) select count(*)=1 from u$$],
    array['36 Coordinador desactivado ya NO ve los turnos de su auxiliar','cv_a','bool', $$select count(*)=0 from public.shifts where id=':s1'$$],
    array['37 Coordinador desactivado NO puede revisar OT','cv_a','falla',
      $$select public.review_work_order(':o1','no_validada','x',4)$$],
    array['38 Descuadre sin monto rechazado aunque traiga legacy_id','av1','falla',
      $$insert into public.shifts(id,shift_date,station_code,shift_type,result,legacy_id) values (gen_random_uuid(),current_date-1,'RE','fijo','no_cuadrada','viejo-1')$$],
    -- Migración 005: avisos al coordinador
    array['39 Coordinador recibe el aviso del descuadre de SU auxiliar','cv_a','bool',
      $$select exists (select 1 from public.notifications where kind='descuadre' and shift_id=':s1' and recipient_id=':cv_a')$$],
    array['40 Coordinador recibe el aviso de la OT nueva de SU auxiliar','cv_a','bool',
      $$select exists (select 1 from public.notifications where kind='nueva_ot' and work_order_id=':o1')$$],
    array['41 Otro coordinador NO recibe avisos de auxiliares ajenos','sistema','bool',
      $$select not exists (select 1 from public.notifications where recipient_id=':cv_b' and actor_id=':av1')$$],
    array['42 AV no puede consultar quiénes son los coordinadores (función interna)','av1','falla',
      $$select * from public.current_coordinators(':av1')$$],
    array['43 AV no puede fabricar un aviso para su coordinador','av1','falla',
      $$insert into public.notifications(recipient_id,kind,message) values (':cv_a','nueva_ot','falso')$$],
    -- Migración 006: gestión de auxiliares (solo la Edge Function puede)
    array['44 Un coordinador NO puede quitar auxiliares llamando la función directo','cv_b','falla',
      $$select public.staff_remove_auxiliary(':cv_b',':av2','saltarse la app')$$],
    array['45 Un auxiliar NO puede reincorporarse ni crear cuentas por su cuenta','av1','falla',
      $$select public.staff_register_auxiliary(':av1',gen_random_uuid(),'intruso','Intruso')$$],
    -- Migración 008: mensajes del coordinador y celulares
    array['46 Un auxiliar NO puede mandar mensajes de coordinador','av1','falla',
      $$select public.send_coordinator_message(':av1','hola, soy yo')$$],
    array['47 Un coordinador NO puede escribir a auxiliares de otro equipo','cv_b','falla',
      $$select public.send_coordinator_message(':av1','mensaje ajeno')$$],
    array['48 Un coordinador NO puede cambiar el celular de un auxiliar ajeno','cv_b','falla',
      $$select public.set_auxiliary_phone(':av1','+593990000000')$$],
    array['49 Un auxiliar NO escribe celulares directo en la tabla','av1','falla',
      $$insert into public.auxiliary_contacts(auxiliary_id, phone) values (':av1','+593990000000')$$]
  ];
begin
  insert into auth.users (id, instance_id, aud, role, email)
  select u, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', e
  from (values (cv_a,'cv_a@prueba.invalid'),(cv_b,'cv_b@prueba.invalid'),(av1,'av1@prueba.invalid'),(av2,'av2@prueba.invalid')) v(u,e);
  insert into public.profiles (id, username, full_name, role) values
    (cv_a,'cv_prueba_a','Coordinador Prueba A','cv'), (cv_b,'cv_prueba_b','Coordinador Prueba B','cv'),
    (av1,'av_prueba_1','Auxiliar Prueba 1','av'), (av2,'av_prueba_2','Auxiliar Prueba 2','av');
  insert into public.coordinator_auxiliaries (coordinator_id, auxiliary_id) values (cv_a, av1), (cv_b, av2);

  execute 'set local role authenticated';
  foreach t slice 1 in array pruebas loop
    total := total + 1;
    usuario := case t[2] when 'av1' then av1 when 'av2' then av2 when 'cv_a' then cv_a when 'cv_b' then cv_b end;
    perform set_config('request.jwt.claims', json_build_object('sub', usuario, 'role', 'authenticated')::text, true);
    q := replace(replace(replace(replace(replace(replace(replace(t[4],
           ':av1', av1::text), ':av2', av2::text), ':cv_a', cv_a::text), ':cv_b', cv_b::text),
           ':s1', s1::text), ':o1', o1::text), ':o2', o2::text);
    detalle := '';
    begin
      if t[2] = 'anon' then execute 'set local role anon'; end if;
      if t[2] = 'sistema' then execute 'reset role'; end if;
      if t[3] = 'bool' then
        execute q into ok;
      else
        execute q; ok := false; detalle := ' (no dio error y debía fallar)';
      end if;
    exception when others then
      if t[3] = 'falla' then ok := true; detalle := ' → ' || sqlerrm; else ok := false; detalle := ' → ERROR: ' || sqlerrm; end if;
    end;
    if t[2] in ('anon', 'sistema') then execute 'set local role authenticated'; end if;
    if not coalesce(ok, false) then fallos := fallos + 1; end if;
    resultado := resultado || chr(10) || (case when coalesce(ok,false) then 'OK   ' else 'FALLA' end) || ' ' || t[1] || detalle;
  end loop;
  execute 'reset role';
  raise exception E'RESULTADO (todo se deshizo): % de % correctas%', total - fallos, total, resultado;
end
$prueba$;


-- =========================================================
-- Bloque extra (migración 008): lo que SÍ debe funcionar, con un
-- coordinador activo y su auxiliar. También se deshace solo.
-- =========================================================
do $prueba$
declare
  cv uuid := gen_random_uuid(); av uuid := gen_random_uuid(); otro uuid := gen_random_uuid();
  ok1 boolean; ok2 boolean; ok3 boolean; ok4 boolean;
begin
  insert into auth.users (id, instance_id, aud, role, email)
  select u, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', e
  from (values (cv,'cv8@prueba.invalid'),(av,'av8@prueba.invalid'),(otro,'av9@prueba.invalid')) v(u,e);
  insert into public.profiles (id, username, full_name, role) values
    (cv,'cv_prueba_8','Coordinador Prueba 8','cv'), (av,'av_prueba_8','Auxiliar Prueba 8','av'), (otro,'av_prueba_9','Auxiliar Prueba 9','av');
  insert into public.coordinator_auxiliaries (coordinator_id, auxiliary_id) values (cv, av);
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', cv, 'role', 'authenticated')::text, true);
  perform public.set_auxiliary_phone(av, '+593979238796');
  perform public.send_coordinator_message(av, 'Hola, prueba de mensaje');
  perform set_config('request.jwt.claims', json_build_object('sub', av, 'role', 'authenticated')::text, true);
  select count(*) = 1 into ok1 from public.notifications where recipient_id = av and kind = 'mensaje';
  select count(*) = 1 into ok2 from public.auxiliary_contacts where auxiliary_id = av;
  perform set_config('request.jwt.claims', json_build_object('sub', otro, 'role', 'authenticated')::text, true);
  select count(*) = 0 into ok3 from public.auxiliary_contacts;
  select count(*) = 0 into ok4 from public.notifications where recipient_id = av;
  execute 'reset role';
  raise exception E'RESULTADO 008 (todo se deshizo): mensaje llega=% · ve su celular=% · otro AV no ve celulares=% · otro AV no ve el mensaje=%',
    ok1, ok2, ok3, ok4;
end
$prueba$;
