-- =========================================================
-- 010 · El auxiliar puede ELIMINAR un turno aunque su OT ya esté revisada
-- =========================================================
-- Pedido del usuario (12/12/2026): si el auxiliar registró mal un turno
-- con OT y el coordinador ya la revisó (por ejemplo, la validó), el
-- auxiliar puede eliminar ese turno, y el turno y su OT dejan de verse
-- también en el portal del coordinador.
--
-- Cómo:
--   1. tg_shift_rules: un turno con OT revisada sigue sin poder EDITARSE,
--      pero ahora sí se puede ANULAR (solo cambia state y void_reason).
--   2. Al anular un turno, sus OT activas se anulan solas en el mismo
--      momento (trigger shifts_void_work_orders). Así el coordinador no
--      se queda con una OT suelta.
--   3. Los avisos de una OT anulada ya no se muestran (los filtra la app
--      con work_orders.state).
--
-- No borra nada: "eliminar" = anular con motivo (state = 'anulado'),
-- como siempre. La auditoría guarda el turno y la OT con su historial.
-- REVERTIR: volver a crear tg_shift_rules como en 004 y
--   drop trigger shifts_void_work_orders on public.shifts;
-- =========================================================

-- 1. Editar sigue bloqueado; anular, no
create or replace function public.tg_shift_rules()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_solo_anula boolean;
begin
  if new.shift_date > (now() at time zone 'America/Guayaquil')::date then
    raise exception 'La fecha del turno no puede ser futura';
  end if;
  if new.result = 'no_cuadrada'
     and (new.difference_type is null or new.amount_cents is null) then
    raise exception 'Indica si fue faltante o sobrante y el monto';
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

-- 2. Turno anulado → sus OT activas también (pendientes o revisadas)
create function public.tg_shift_void_work_orders()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if old.state = 'activo' and new.state = 'anulado' then
    update public.work_orders
       set state = 'anulado',
           void_reason = 'Se eliminó su turno'
     where shift_id = new.id and state = 'activo';
  end if;
  return new;
end $$;
revoke execute on function public.tg_shift_void_work_orders() from public, anon, authenticated;

create trigger shifts_void_work_orders after update of state on public.shifts
  for each row execute function public.tg_shift_void_work_orders();
