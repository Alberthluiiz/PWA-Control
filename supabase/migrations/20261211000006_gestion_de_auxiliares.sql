-- =========================================================
-- 006 · El coordinador gestiona a SUS auxiliares
-- =========================================================
-- Crear la cuenta de un auxiliar, darle una contraseña nueva, quitarlo
-- de su lista (queda desactivado) o reincorporar a uno sin coordinador.
--
-- Crear cuentas y cambiar contraseñas necesita la clave de administrador
-- de Supabase, que NUNCA va en la app: lo hace la Edge Function
-- "gestion-auxiliares" (supabase/functions/gestion-auxiliares). Estas
-- funciones las llama SOLO esa Edge Function (rol service_role): la app
-- no puede ejecutarlas. Cada una revisa que quien pide sea un
-- coordinador ACTIVO y que el auxiliar sea suyo, y deja todo en la
-- auditoría.
--
-- No borra ni reemplaza datos: quitar = cerrar la asignación y
-- desactivar la cuenta. Sus turnos y OT se conservan.
-- =========================================================

-- La auditoría también registra lo que pasa con las cuentas
alter table public.audit_log drop constraint audit_log_entity_check;
alter table public.audit_log add constraint audit_log_entity_check
  check (entity in ('shift', 'work_order', 'discount', 'account'));

-- ¿Es un coordinador activo? Si no, error.
create function public.staff_require_coordinator(p_actor uuid)
returns void
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.profiles where id = p_actor and role = 'cv' and active) then
    raise exception 'Solo un coordinador activo puede gestionar auxiliares';
  end if;
end $$;

-- ¿Este auxiliar está HOY a cargo de este coordinador? Si no, error.
create function public.staff_require_my_auxiliary(p_actor uuid, p_aux uuid)
returns void
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform public.staff_require_coordinator(p_actor);
  if not exists (
    select 1 from public.coordinator_auxiliaries
    where coordinator_id = p_actor and auxiliary_id = p_aux and valid_to is null
  ) then
    raise exception 'Ese auxiliar no está a tu cargo';
  end if;
end $$;

create function public.staff_log(p_actor uuid, p_aux uuid, p_action text, p_comment text default null)
returns void
language sql security definer set search_path = ''
as $$
  insert into public.audit_log (entity, entity_id, auxiliary_id, actor_id, action, comment)
  values ('account', p_aux, p_aux, p_actor, p_action, p_comment)
$$;

-- 1. Cuenta nueva (la Edge Function ya creó el usuario de acceso)
create function public.staff_register_auxiliary(p_actor uuid, p_aux uuid, p_username text, p_full_name text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform public.staff_require_coordinator(p_actor);
  insert into public.profiles (id, username, full_name, role) values (p_aux, p_username, p_full_name, 'av');
  insert into public.coordinator_auxiliaries (coordinator_id, auxiliary_id) values (p_actor, p_aux);
  perform public.staff_log(p_actor, p_aux, 'cuenta_creada');
end $$;

-- 2. Contraseña nueva: se revisa ANTES de cambiarla y se anota DESPUÉS
create function public.staff_check_password_reset(p_actor uuid, p_aux uuid)
returns text
language plpgsql stable security definer set search_path = ''
as $$
declare v_usuario text;
begin
  perform public.staff_require_my_auxiliary(p_actor, p_aux);
  select username into v_usuario from public.profiles where id = p_aux and role = 'av' and active;
  if v_usuario is null then raise exception 'Esa cuenta está desactivada'; end if;
  return v_usuario;
end $$;

create function public.staff_log_password_reset(p_actor uuid, p_aux uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform public.staff_require_my_auxiliary(p_actor, p_aux);
  perform public.staff_log(p_actor, p_aux, 'contrasena_nueva');
end $$;

-- 3. Quitar de la lista: se cierra la asignación y se desactiva la cuenta.
--    La asignación se cierra con fecha de AYER (si empezó antes) para que
--    deje de verse al momento.
create function public.staff_remove_auxiliary(p_actor uuid, p_aux uuid, p_reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform public.staff_require_my_auxiliary(p_actor, p_aux);
  if char_length(coalesce(trim(p_reason), '')) < 3 then
    raise exception 'Escribe el motivo (al menos 3 letras)';
  end if;
  update public.coordinator_auxiliaries
     set valid_to = greatest(valid_from, current_date - 1)
   where coordinator_id = p_actor and auxiliary_id = p_aux and valid_to is null;
  update public.profiles set active = false, updated_at = now() where id = p_aux;
  perform public.staff_log(p_actor, p_aux, 'quitado', trim(p_reason));
end $$;

-- 4. Reincorporar a un auxiliar que hoy no tiene coordinador
create function public.staff_reinstate_auxiliary(p_actor uuid, p_aux uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform public.staff_require_coordinator(p_actor);
  if not exists (select 1 from public.profiles where id = p_aux and role = 'av') then
    raise exception 'Ese auxiliar no existe';
  end if;
  if exists (select 1 from public.coordinator_auxiliaries where auxiliary_id = p_aux and valid_to is null) then
    raise exception 'Ese auxiliar ya tiene coordinador';
  end if;
  insert into public.coordinator_auxiliaries (coordinator_id, auxiliary_id) values (p_actor, p_aux);
  update public.profiles set active = true, updated_at = now() where id = p_aux;
  perform public.staff_log(p_actor, p_aux, 'reincorporado');
end $$;

-- 5. Auxiliares que hoy no tienen coordinador (para reincorporar)
create function public.staff_available_auxiliaries(p_actor uuid)
returns table (id uuid, username text, full_name text, active boolean)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform public.staff_require_coordinator(p_actor);
  return query
    select p.id, p.username, p.full_name, p.active
    from public.profiles p
    where p.role = 'av'
      and not exists (select 1 from public.coordinator_auxiliaries ca
                      where ca.auxiliary_id = p.id and ca.valid_to is null)
    order by p.full_name;
end $$;

-- Solo la Edge Function (service_role) puede llamarlas; la app, no
revoke execute on function
  public.staff_require_coordinator(uuid),
  public.staff_require_my_auxiliary(uuid, uuid),
  public.staff_log(uuid, uuid, text, text),
  public.staff_register_auxiliary(uuid, uuid, text, text),
  public.staff_check_password_reset(uuid, uuid),
  public.staff_log_password_reset(uuid, uuid),
  public.staff_remove_auxiliary(uuid, uuid, text),
  public.staff_reinstate_auxiliary(uuid, uuid),
  public.staff_available_auxiliaries(uuid)
from public, anon, authenticated;
grant execute on function
  public.staff_register_auxiliary(uuid, uuid, text, text),
  public.staff_check_password_reset(uuid, uuid),
  public.staff_log_password_reset(uuid, uuid),
  public.staff_remove_auxiliary(uuid, uuid, text),
  public.staff_reinstate_auxiliary(uuid, uuid),
  public.staff_available_auxiliaries(uuid)
to service_role;
