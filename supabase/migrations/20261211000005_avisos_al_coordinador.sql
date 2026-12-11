-- =========================================================
-- 005 · Avisos al coordinador
-- =========================================================
-- Hasta ahora solo el auxiliar recibía avisos (cuando el coordinador
-- revisa una OT). Con esto el coordinador también se entera, al instante,
-- cuando uno de SUS auxiliares:
--   · registra un turno que no cuadró (faltante o sobrante), o
--   · registra una OT.
-- No borra ni cambia datos: solo amplía los tipos de aviso permitidos y
-- agrega dos disparadores. Lo que se sube desde la versión anterior de la
-- app (legacy_id) no genera avisos, para no llenar la campana de golpe.
-- =========================================================

alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check
  check (kind in ('validada', 'no_validada', 'corregida', 'comentario', 'reabierta', 'nueva_ot', 'descuadre'));

-- El aviso del descuadre recuerda de qué turno es
alter table public.notifications add column shift_id uuid references public.shifts (id);

-- Coordinadores vigentes y activos de un auxiliar
create function public.current_coordinators(p_aux uuid)
returns setof uuid
language sql stable security definer set search_path = ''
as $$
  select ca.coordinator_id
  from public.coordinator_auxiliaries ca
  join public.profiles p on p.id = ca.coordinator_id
  where ca.auxiliary_id = p_aux
    and ca.valid_from <= current_date
    and (ca.valid_to is null or ca.valid_to >= current_date)
    and p.role = 'cv' and p.active
$$;
revoke execute on function public.current_coordinators(uuid) from public, anon, authenticated;

create function public.money_text(p_cents integer)
returns text
language sql immutable set search_path = ''
as $$ select '$' || replace(to_char(p_cents / 100.0, 'FM9999990.00'), '.', ',') $$;

create function public.tg_notify_coordinator()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_nombre text;
  v_mensaje text;
begin
  if new.legacy_id is not null or new.state <> 'activo' then return new; end if;
  select full_name into v_nombre from public.profiles where id = new.auxiliary_id;

  if tg_table_name = 'shifts' then
    if new.result <> 'no_cuadrada' then return new; end if;
    v_mensaje := v_nombre || ' registró un ' || new.difference_type::text || ' de '
      || public.money_text(new.amount_cents) || ' (' || new.station_code || ', '
      || to_char(new.shift_date, 'DD/MM') || ')';
    insert into public.notifications (recipient_id, actor_id, shift_id, kind, message)
    select c, new.auxiliary_id, new.id, 'descuadre', v_mensaje
    from public.current_coordinators(new.auxiliary_id) c;
  else
    v_mensaje := v_nombre || ' registró la ' || new.number || ' (' || new.difference_type::text
      || ' de ' || public.money_text(new.amount_cents) || '). Espera tu revisión.';
    insert into public.notifications (recipient_id, actor_id, work_order_id, kind, message)
    select c, new.auxiliary_id, new.id, 'nueva_ot', v_mensaje
    from public.current_coordinators(new.auxiliary_id) c;
  end if;
  return new;
end $$;
revoke execute on function public.tg_notify_coordinator() from public, anon, authenticated;

create trigger shifts_notify_coordinator after insert on public.shifts
  for each row execute function public.tg_notify_coordinator();
create trigger work_orders_notify_coordinator after insert on public.work_orders
  for each row execute function public.tg_notify_coordinator();
