-- =========================================================
-- Un descuadre SIEMPRE lleva tipo (faltante/sobrante) y monto
-- =========================================================
-- Antes: si el turno traía legacy_id (subido desde la versión local),
-- se aceptaba un descuadre sin monto. Riesgo: alguien podía enviar a
-- mano un legacy_id y registrar un faltante SIN monto, que no se
-- descontaría. Decisión del 11/12/2026 (opción a): exigir siempre el
-- monto. Los descuadres viejos sin monto no se suben: quedan en el
-- celular y la app los lista como "no se pudieron subir".
--
-- Solo reemplaza la función del trigger (no borra ni cambia datos).
-- Antes de aplicarla se comprobó que no había descuadres sin monto.
-- =========================================================
create or replace function public.tg_shift_rules()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.shift_date > (now() at time zone 'America/Guayaquil')::date then
    raise exception 'La fecha del turno no puede ser futura';
  end if;
  if new.result = 'no_cuadrada'
     and (new.difference_type is null or new.amount_cents is null) then
    raise exception 'Indica si fue faltante o sobrante y el monto';
  end if;
  if tg_op = 'UPDATE' and current_user = 'authenticated' and exists (
       select 1 from public.work_orders w
       where w.shift_id = old.id and w.state = 'activo' and w.status <> 'pendiente') then
    raise exception 'Este turno tiene OT revisadas por tu coordinador: ya no se puede modificar';
  end if;
  return new;
end $$;
