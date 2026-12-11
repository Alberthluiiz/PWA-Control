-- =========================================================
-- 007 · Nombre del OR (Operador de Recaudo) que entregó la OT
-- =========================================================
-- Pedido del usuario (11/12/2026): al registrar el número de OT,
-- anotar también el nombre del OR que la dio, para llevar mejor control.
--
-- Solo AGREGA una columna opcional: las OT que ya existen quedan igual
-- (sin nombre). La app lo pide como obligatorio en las OT nuevas o al
-- editarlas. No cambia permisos: el auxiliar ya puede escribir sus OT
-- pendientes (RLS + tg_work_order_rules) y la auditoría registra el
-- cambio sola (guarda la fila completa).
-- El coordinador lo ve pero no lo corrige (review_work_order no cambia).
alter table public.work_orders
  add column operator_name text
  check (operator_name is null or char_length(btrim(operator_name)) between 2 and 80);

comment on column public.work_orders.operator_name is
  'Nombre del OR (Operador de Recaudo) que entregó la OT, escrito por el auxiliar';
