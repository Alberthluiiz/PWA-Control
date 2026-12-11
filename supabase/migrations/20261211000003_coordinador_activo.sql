-- =========================================================
-- PWA-Control · Un coordinador DESACTIVADO ya no ve los datos de sus auxiliares
-- =========================================================
-- Problema (encontrado el 11/12/2026, sin cuentas reales todavía):
--   can_see_auxiliary() revisaba la asignación del coordinador pero no
--   si su cuenta seguía activa. Un coordinador desactivado con la sesión
--   todavía abierta (hasta 1 hora) podía LEER turnos, OT y auditoría de
--   sus auxiliares. Revisar OT ya estaba bloqueado (usa my_role()).
-- Arreglo: la rama del coordinador exige my_role() = 'cv', y my_role()
--   solo responde si el perfil está activo.
-- No borra ni cambia datos: solo reemplaza la función (mismos permisos).
-- Prueba: supabase/tests/pruebas_seguridad.sql, casos 35 a 37.
-- =========================================================
create or replace function public.can_see_auxiliary(p_aux uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select p_aux = auth.uid()
      or (public.my_role() = 'cv' and exists (
           select 1 from public.coordinator_auxiliaries ca
           where ca.coordinator_id = auth.uid()
             and ca.auxiliary_id = p_aux
             and ca.valid_from <= current_date
             and (ca.valid_to is null or ca.valid_to >= current_date)))
      or public.my_role() = 'admin'
$$;
