-- =========================================================
-- 009 · Gestión de auxiliares 2: nombre, contraseña personal,
--       quitar sin desactivar y avisos solo con OT
-- =========================================================
-- Pedido del usuario (12/12/2026):
--   1. El coordinador puede CORREGIR EL NOMBRE de un auxiliar suyo si se
--      registró mal (función rename_auxiliary, queda en la auditoría).
--   2. La contraseña que genera la app es TEMPORAL: al entrar, el
--      auxiliar debe poner una contraseña personal. Marca
--      profiles.must_change_password (la pone el servidor al crear la
--      cuenta o al dar una contraseña nueva; la quita el propio usuario
--      con password_changed() después de cambiarla).
--   3. QUITAR a un auxiliar: sale de la lista del coordinador y el
--      coordinador ya no ve NADA suyo (turnos, OT, avisos), pero la
--      cuenta sigue ACTIVA: el auxiliar entra y ve todos sus datos.
--      (Antes, quitar desactivaba la cuenta.) Queda "sin coordinador":
--      solo su nombre aparece en "Reincorporar".
--   4. Avisos al coordinador SOLO cuando el turno trae OT. Un descuadre
--      sin OT ya no le llega.
--
-- No borra datos. Los avisos viejos de un auxiliar quitado NO se borran:
-- la política de lectura deja de mostrárselos al coordinador.
-- Para revertir: ver el bloque "REVERTIR" al final.
-- =========================================================

-- ---------- 1. Contraseña temporal ----------
alter table public.profiles add column must_change_password boolean not null default false;

-- Los auxiliares reales recibieron contraseñas temporales: se les pide
-- cambiarla la próxima vez que entren. (Las cuentas de prueba, no.)
update public.profiles set must_change_password = true
 where role = 'av' and username not like 'prueba.%' and username <> 'av_prueba';

-- El propio usuario avisa que ya puso su contraseña personal
create function public.password_changed()
returns void
language sql security definer set search_path = ''
as $$
  update public.profiles set must_change_password = false, updated_at = now()
   where id = auth.uid() and must_change_password
$$;
revoke execute on function public.password_changed() from public, anon;
grant execute on function public.password_changed() to authenticated;

-- Cuenta nueva: nace con contraseña temporal
create or replace function public.staff_register_auxiliary(p_actor uuid, p_aux uuid, p_username text, p_full_name text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform public.staff_require_coordinator(p_actor);
  insert into public.profiles (id, username, full_name, role, must_change_password)
  values (p_aux, p_username, p_full_name, 'av', true);
  insert into public.coordinator_auxiliaries (coordinator_id, auxiliary_id) values (p_actor, p_aux);
  perform public.staff_log(p_actor, p_aux, 'cuenta_creada');
end $$;

-- Contraseña nueva (la olvidó): también es temporal
create or replace function public.staff_log_password_reset(p_actor uuid, p_aux uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform public.staff_require_my_auxiliary(p_actor, p_aux);
  update public.profiles set must_change_password = true, updated_at = now() where id = p_aux;
  perform public.staff_log(p_actor, p_aux, 'contrasena_nueva');
end $$;

-- ---------- 2. Corregir el nombre ----------
create function public.rename_auxiliary(p_aux uuid, p_full_name text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_nombre text := regexp_replace(btrim(coalesce(p_full_name, '')), '\s+', ' ', 'g');
  v_antes text;
begin
  if public.my_role() is distinct from 'cv' or not exists (
       select 1 from public.coordinator_auxiliaries
        where coordinator_id = auth.uid() and auxiliary_id = p_aux and valid_to is null) then
    raise exception 'Solo el coordinador de este auxiliar puede cambiar su nombre' using errcode = '42501';
  end if;
  if char_length(v_nombre) < 2 or char_length(v_nombre) > 120 then
    raise exception 'Escribe el nombre completo (de 2 a 120 letras)';
  end if;
  select full_name into v_antes from public.profiles where id = p_aux and role = 'av';
  if v_antes is null then raise exception 'Ese auxiliar no existe'; end if;
  if v_antes = v_nombre then return; end if;
  update public.profiles set full_name = v_nombre, updated_at = now() where id = p_aux;
  insert into public.audit_log (entity, entity_id, auxiliary_id, actor_id, action, comment)
  values ('account', p_aux, p_aux, auth.uid(), 'nombre_cambiado', v_antes || ' → ' || v_nombre);
end $$;
revoke execute on function public.rename_auxiliary(uuid, text) from public, anon;
grant execute on function public.rename_auxiliary(uuid, text) to authenticated;

-- ---------- 3. Quitar sin desactivar ----------
-- La asignación se cierra con fecha de AYER, así el coordinador deja de
-- ver sus datos al momento (can_see_auxiliary exige valid_to >= hoy).
-- Si la asignación empezó HOY, también se corre su inicio a ayer (antes
-- quedaba visible hasta la medianoche).
create or replace function public.staff_remove_auxiliary(p_actor uuid, p_aux uuid, p_reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform public.staff_require_my_auxiliary(p_actor, p_aux);
  if char_length(coalesce(trim(p_reason), '')) < 3 then
    raise exception 'Escribe el motivo (al menos 3 letras)';
  end if;
  update public.coordinator_auxiliaries
     set valid_from = least(valid_from, current_date - 1),
         valid_to = current_date - 1
   where coordinator_id = p_actor and auxiliary_id = p_aux and valid_to is null;
  perform public.staff_log(p_actor, p_aux, 'quitado', trim(p_reason));
end $$;

-- El auxiliar sigue viendo el nombre de sus coordinadores anteriores
-- (en sus avisos y en el historial de sus OT)
create or replace function public.is_my_coordinator(p_coord uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.coordinator_auxiliaries ca
    where ca.auxiliary_id = auth.uid() and ca.coordinator_id = p_coord)
$$;

-- Avisos: el coordinador solo ve los de auxiliares que hoy puede ver.
-- El auxiliar ve todos los suyos (los manda su coordinador).
drop policy notifications_select on public.notifications;
create policy notifications_select on public.notifications for select to authenticated
  using (recipient_id = (select auth.uid())
         and ((select public.my_role()) is distinct from 'cv'
              or actor_id is null
              or public.can_see_auxiliary(actor_id)));

-- ---------- 4. Avisos al coordinador solo con OT ----------
-- El aviso de OT nueva (work_orders_notify_coordinator) se queda.
drop trigger shifts_notify_coordinator on public.shifts;

-- =========================================================
-- REVERTIR (si hiciera falta):
--   create trigger shifts_notify_coordinator after insert on public.shifts
--     for each row execute function public.tg_notify_coordinator();
--   y volver a crear las funciones y la política como en 001/005/006.
-- =========================================================
