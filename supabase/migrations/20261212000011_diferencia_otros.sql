-- =========================================================
-- 011 · Tercera opción de diferencia: «otros»
-- =========================================================
-- Pedido del usuario (12/12/2026): junto a Faltante y Sobrante, un botón
-- «Otros» para registrar un descuadre que no es ni faltante ni sobrante.
-- Decisiones del usuario:
--   · «Otros» SE DESCUENTA igual que un faltante (si no tiene OT válida).
--   · En el TURNO el monto es OPCIONAL con «otros» (faltante y sobrante
--     siguen exigiendo monto). En la OT el monto sigue siendo obligatorio
--     (work_orders.amount_cents ya es NOT NULL; no se toca).
--   · La observación sigue siendo opcional.
--   · Aparece en Turnos, en OT y en la corrección del coordinador.
--
-- Qué hace (NO borra ni cambia datos; ningún registro existente se toca):
--   1. Agrega el valor 'otros' al tipo difference_type.
--   2. tg_shift_rules: igual que en 010, pero el monto puede faltar si la
--      diferencia es 'otros'.
--   3. tg_notify_coordinator: igual que en 005, pero el aviso dice
--      "un descuadre (otros)" y "sin monto" cuando no hay monto. Sin este
--      cambio, un turno «otros» sin monto dejaría el aviso vacío y la base
--      rechazaría el turno.
--
-- Se compara con difference_type::text para no usar el valor nuevo del
-- tipo en la misma transacción en que se crea.
--
-- REVERTIR: volver a crear tg_shift_rules como en 010 y
--   tg_notify_coordinator como en 005. El valor 'otros' del tipo puede
--   quedarse (no estorba); Postgres no permite quitar un valor de un enum
--   sin recrear el tipo, y eso NO se debe hacer con datos reales.
-- =========================================================

-- 1. Nuevo valor
alter type public.difference_type add value if not exists 'otros';

-- 2. Reglas del turno
create or replace function public.tg_shift_rules()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_solo_anula boolean;
begin
  if new.shift_date > (now() at time zone 'America/Guayaquil')::date then
    raise exception 'La fecha del turno no puede ser futura';
  end if;
  if new.result = 'no_cuadrada'
     and (new.difference_type is null
          or (new.amount_cents is null and new.difference_type::text <> 'otros')) then
    raise exception 'Indica si fue faltante, sobrante u otros y el monto';
  end if;
  if tg_op = 'UPDATE' and current_user = 'authenticated' then
    -- ¿Lo único que cambia es pasar a anulado (con su motivo)?
    v_solo_anula := old.state = 'activo' and new.state = 'anulado'
      and (to_jsonb(new) - array['state', 'void_reason', 'version', 'updated_at', 'updated_by'])
        = (to_jsonb(old) - array['state', 'void_reason', 'version', 'updated_at', 'updated_by']);
    if not v_solo_anula and exists (
         select 1 from public.work_orders w
         where w.shift_id = old.id and w.state = 'activo' and w.status <> 'pendiente') then
      raise exception 'Este turno tiene OT revisadas por tu coordinador: ya no se puede modificar (sí puedes eliminarlo)';
    end if;
  end if;
  return new;
end $$;

-- 3. Aviso al coordinador (texto correcto con «otros» y sin monto)
create or replace function public.tg_notify_coordinator()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_nombre text;
  v_mensaje text;
  v_tipo text;
begin
  if new.legacy_id is not null or new.state <> 'activo' then return new; end if;
  select full_name into v_nombre from public.profiles where id = new.auxiliary_id;
  v_tipo := case when new.difference_type::text = 'otros' then 'descuadre (otros)'
                 else coalesce(new.difference_type::text, 'descuadre') end;

  if tg_table_name = 'shifts' then
    if new.result <> 'no_cuadrada' then return new; end if;
    v_mensaje := coalesce(v_nombre, 'Un auxiliar') || ' registró un ' || v_tipo
      || coalesce(' de ' || public.money_text(new.amount_cents), ' sin monto')
      || ' (' || new.station_code || ', ' || to_char(new.shift_date, 'DD/MM') || ')';
    insert into public.notifications (recipient_id, actor_id, shift_id, kind, message)
    select c, new.auxiliary_id, new.id, 'descuadre', v_mensaje
    from public.current_coordinators(new.auxiliary_id) c;
  else
    v_mensaje := coalesce(v_nombre, 'Un auxiliar') || ' registró la ' || new.number || ' (' || v_tipo
      || coalesce(' de ' || public.money_text(new.amount_cents), '') || '). Espera tu revisión.';
    insert into public.notifications (recipient_id, actor_id, work_order_id, kind, message)
    select c, new.auxiliary_id, new.id, 'nueva_ot', v_mensaje
    from public.current_coordinators(new.auxiliary_id) c;
  end if;
  return new;
end $$;
revoke execute on function public.tg_notify_coordinator() from public, anon, authenticated;
