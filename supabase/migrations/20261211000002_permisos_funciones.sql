-- =========================================================
-- PWA-Control · Permisos de funciones
-- =========================================================
-- Supabase da EXECUTE a "authenticated" en cada función nueva. La app
-- solo debe poder llamar a 4: las 3 que usan las políticas RLS y
-- review_work_order. Las funciones de trigger y jsonb_diff quedan
-- cerradas (aviso "security definer function executable" de Supabase).
-- =========================================================
revoke execute on all functions in schema public from public, anon, authenticated;

grant execute on function public.my_role(), public.can_see_auxiliary(uuid),
  public.is_my_coordinator(uuid) to authenticated;
grant execute on function public.review_work_order(uuid, public.ot_status, text, integer, jsonb) to authenticated;

-- Las funciones que se creen después tampoco quedan abiertas por defecto
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
