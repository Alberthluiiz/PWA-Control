-- =========================================================
-- 008 · Mensajes del coordinador y celular de cada auxiliar
-- =========================================================
-- Pedido del usuario (11/12/2026): en el panel del coordinador, un
-- apartado con quienes necesitan mejorar, para mandarles un mensaje
-- personalizado (con su porcentaje) que llegue a la app del auxiliar y
-- a su WhatsApp. Decisiones del usuario:
--   - WhatsApp: botón que abre WhatsApp con el texto listo (wa.me);
--     el coordinador toca Enviar. No hay envío automático (no hay API).
--   - El celular de cada auxiliar lo registra su coordinador.
--
-- Solo AGREGA cosas: una tabla nueva, un tipo de aviso nuevo y dos
-- funciones. No cambia ni borra datos existentes.

-- ---------- 1. Celular del auxiliar ----------
-- Aparte de profiles: es un dato personal que solo ven el propio
-- auxiliar y su coordinador vigente (RLS). Formato internacional
-- (+593...). La app no escribe directo: usa set_auxiliary_phone.
create table public.auxiliary_contacts (
  auxiliary_id uuid primary key references public.profiles (id),
  phone text not null check (phone ~ '^\+[1-9][0-9]{7,14}$'),
  updated_by uuid references public.profiles (id),
  updated_at timestamptz not null default now()
);
alter table public.auxiliary_contacts enable row level security;
revoke all on public.auxiliary_contacts from anon;
revoke insert, update, delete, truncate on public.auxiliary_contacts from authenticated;
grant select on public.auxiliary_contacts to authenticated;
create policy auxiliary_contacts_select on public.auxiliary_contacts for select to authenticated
  using (public.can_see_auxiliary(auxiliary_id));

-- Guardar o quitar (p_phone vacío) el celular de UN auxiliar a mi cargo
create function public.set_auxiliary_phone(p_aux uuid, p_phone text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_phone text := nullif(btrim(coalesce(p_phone, '')), '');
begin
  if public.my_role() is distinct from 'cv' or p_aux = auth.uid() or not public.can_see_auxiliary(p_aux) then
    raise exception 'Solo el coordinador de este auxiliar puede cambiar su celular' using errcode = '42501';
  end if;
  if v_phone is not null and v_phone !~ '^\+[1-9][0-9]{7,14}$' then
    raise exception 'El celular no es válido (ej: 0991234567)';
  end if;
  if v_phone is null then
    delete from public.auxiliary_contacts where auxiliary_id = p_aux;
  else
    insert into public.auxiliary_contacts (auxiliary_id, phone, updated_by, updated_at)
    values (p_aux, v_phone, auth.uid(), now())
    on conflict (auxiliary_id) do update
      set phone = excluded.phone, updated_by = excluded.updated_by, updated_at = now();
  end if;
  -- Auditoría sin el número completo (solo los últimos 3 dígitos)
  insert into public.audit_log (entity, entity_id, auxiliary_id, actor_id, action, comment)
  values ('account', p_aux, p_aux, auth.uid(), 'celular',
          case when v_phone is null then 'Celular quitado' else 'Celular terminado en ' || right(v_phone, 3) end);
end $$;

-- ---------- 2. Mensaje del coordinador ----------
alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('validada', 'no_validada', 'corregida', 'comentario', 'reabierta', 'nueva_ot', 'descuadre', 'mensaje'));

-- El coordinador manda un aviso a UN auxiliar a su cargo. El texto lo
-- arma la app (mensaje del coordinador + porcentaje del mes).
create function public.send_coordinator_message(p_aux uuid, p_message text)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
  v_texto text := btrim(coalesce(p_message, ''));
begin
  if public.my_role() is distinct from 'cv' or p_aux = auth.uid() or not public.can_see_auxiliary(p_aux) then
    raise exception 'Solo puedes enviar mensajes a tus auxiliares' using errcode = '42501';
  end if;
  if char_length(v_texto) < 3 or char_length(v_texto) > 1000 then
    raise exception 'Escribe un mensaje (de 3 a 1000 letras)';
  end if;
  -- Freno contra envíos por error en bucle: máximo 10 por auxiliar por hora
  if (select count(*) from public.notifications
      where recipient_id = p_aux and actor_id = auth.uid() and kind = 'mensaje'
        and created_at > now() - interval '1 hour') >= 10 then
    raise exception 'Ya enviaste muchos mensajes a este auxiliar en la última hora';
  end if;
  insert into public.notifications (recipient_id, actor_id, kind, message)
  values (p_aux, auth.uid(), 'mensaje', v_texto)
  returning id into v_id;
  return v_id;
end $$;

revoke execute on function public.set_auxiliary_phone(uuid, text), public.send_coordinator_message(uuid, text) from public, anon;
grant execute on function public.set_auxiliary_phone(uuid, text), public.send_coordinator_message(uuid, text) to authenticated;
