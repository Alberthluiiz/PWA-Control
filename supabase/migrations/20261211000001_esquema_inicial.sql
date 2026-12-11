-- =========================================================
-- PWA-Control · Esquema inicial (AV / CV)
-- =========================================================
-- Reglas confirmadas (11/12/2026):
--   * La OT la crea el AUXILIAR (AV) y siempre nace "pendiente".
--   * Solo el COORDINADOR (CV) asignado la valida, la marca no validada,
--     la corrige o le agrega una observación (función review_work_order).
--     "Corregida" es una marca (corrected = true), no un estado final.
--   * El AV puede editar su OT solo mientras está pendiente. Un turno con
--     OT ya revisadas tampoco se edita.
--   * Nada se borra: los registros se ANULAN con un motivo.
--   * Todo cambio queda en audit_log (lo escriben triggers; nadie puede
--     editarlo ni borrarlo desde la app).
--   * Los IDs de turnos, OT y descuentos los genera el celular (UUID):
--     reenviar el mismo registro no crea duplicados.
--   * Concurrencia: cada registro tiene "version". El cliente actualiza
--     con el filtro version = la que leyó; 0 filas = conflicto.
-- Pendiente (bloque B de preguntas): fórmula de cumplimiento y vistas
-- de resumen.
-- =========================================================

-- ---------- 0. Tipos ----------
create type public.app_role as enum ('av', 'cv', 'admin');
create type public.shift_type as enum ('fijo', 'reserva');
create type public.shift_result as enum ('cuadrada', 'no_cuadrada');
create type public.difference_type as enum ('faltante', 'sobrante');
create type public.ot_status as enum ('pendiente', 'validada', 'no_validada');
create type public.record_state as enum ('activo', 'anulado');

-- ---------- 1. Perfiles ----------
-- Las cuentas las crea el administrador (Auth + fila aquí). El rol NO se
-- puede cambiar desde la app: no hay política de UPDATE.
create table public.profiles (
  id uuid primary key references auth.users (id) on delete restrict,
  username text not null unique check (username ~ '^[a-z0-9._-]{3,40}$'),
  full_name text not null check (char_length(full_name) between 2 and 120),
  role public.app_role not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------- 2. Asignaciones coordinador → auxiliar ----------
-- valid_to = null → asignación vigente. Un AV tiene UN coordinador vigente.
create table public.coordinator_auxiliaries (
  id uuid primary key default gen_random_uuid(),
  coordinator_id uuid not null references public.profiles (id),
  auxiliary_id uuid not null references public.profiles (id),
  valid_from date not null default current_date,
  valid_to date,
  created_at timestamptz not null default now(),
  check (coordinator_id <> auxiliary_id),
  check (valid_to is null or valid_to >= valid_from)
);
create unique index coordinator_auxiliaries_un_vigente
  on public.coordinator_auxiliaries (auxiliary_id) where valid_to is null;
create index coordinator_auxiliaries_coord_idx
  on public.coordinator_auxiliaries (coordinator_id) where valid_to is null;

-- ---------- 3. Estaciones (las mismas de la app 1.5.x) ----------
create table public.stations (
  code text primary key check (code ~ '^[A-Z]{2,4}$'),
  name text not null unique,
  active boolean not null default true
);
insert into public.stations (code, name) values
  ('QU', 'Quitumbe'), ('MV', 'Morán Valverde'), ('SO', 'Solanda'),
  ('CA', 'Cardenal de la Torre'), ('RE', 'Recreo'), ('MA', 'Magdalena'),
  ('SF', 'San Francisco'), ('AL', 'Alameda'), ('EJ', 'Ejido'),
  ('UC', 'Universidad Central'), ('PR', 'Pradera'), ('LC', 'Carolina'),
  ('IN', 'Iñaquito'), ('JI', 'Jipijapa'), ('LA', 'Labrador');

-- ---------- 4. Turnos ----------
create table public.shifts (
  id uuid primary key,                       -- generado en el celular
  auxiliary_id uuid not null references public.profiles (id),
  shift_date date not null check (shift_date >= date '2024-01-01'),
  station_code text not null references public.stations (code),
  shift_type public.shift_type not null,
  result public.shift_result not null,
  difference_type public.difference_type,
  amount_cents integer check (amount_cents between 1 and 10000000),
  observation text not null default '' check (char_length(observation) <= 500),
  state public.record_state not null default 'activo',
  void_reason text check (void_reason is null or char_length(void_reason) <= 300),
  legacy_id text check (legacy_id is null or char_length(legacy_id) <= 60), -- id de la app 1.5.x
  version integer not null default 1,
  created_by uuid references public.profiles (id),
  updated_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- cuadrada → sin diferencia ni monto
  check (result = 'no_cuadrada' or (difference_type is null and amount_cents is null)),
  -- un monto siempre dice si es faltante o sobrante
  check (amount_cents is null or difference_type is not null),
  -- anular exige motivo
  check (state = 'activo' or char_length(coalesce(void_reason, '')) >= 3)
);
create index shifts_aux_fecha_idx on public.shifts (auxiliary_id, shift_date);

-- ---------- 5. Órdenes de trabajo ----------
create table public.work_orders (
  id uuid primary key,                       -- generado en el celular
  auxiliary_id uuid not null references public.profiles (id),
  number text not null check (number ~ '^OT-[A-Z0-9]{3,20}$'),
  ot_date date not null check (ot_date >= date '2024-01-01'),
  shift_id uuid references public.shifts (id),
  incident_type text not null
    check (incident_type in ('apertura', 'recarga', 'cashtoday', 'no-autorizada', 'anulacion', 'otro')),
  difference_type public.difference_type not null,
  amount_cents integer not null check (amount_cents between 1 and 10000000),
  reason text not null check (char_length(reason) between 1 and 500),
  status public.ot_status not null default 'pendiente',
  corrected boolean not null default false,
  coordinator_comment text not null default '' check (char_length(coordinator_comment) <= 1000),
  reviewed_by uuid references public.profiles (id),
  reviewed_at timestamptz,
  state public.record_state not null default 'activo',
  void_reason text check (void_reason is null or char_length(void_reason) <= 300),
  legacy_id text check (legacy_id is null or char_length(legacy_id) <= 60),
  version integer not null default 1,
  created_by uuid references public.profiles (id),
  updated_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (state = 'activo' or char_length(coalesce(void_reason, '')) >= 3)
);
-- El número de OT no se repite para el mismo auxiliar (entre las activas)
create unique index work_orders_numero_un
  on public.work_orders (auxiliary_id, number) where state = 'activo';
create index work_orders_aux_fecha_idx on public.work_orders (auxiliary_id, ot_date);
create index work_orders_shift_idx on public.work_orders (shift_id);
create index work_orders_pendientes_idx on public.work_orders (auxiliary_id) where status = 'pendiente';

-- ---------- 6. Descuentos aplicados en rol ----------
create table public.discounts_applied (
  id uuid primary key,                       -- generado en el celular
  auxiliary_id uuid not null references public.profiles (id),
  period text not null check (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  applied_date date not null,
  amount_cents integer not null check (amount_cents between 1 and 10000000),
  reference text not null default '' check (char_length(reference) <= 60),
  state public.record_state not null default 'activo',
  void_reason text check (void_reason is null or char_length(void_reason) <= 300),
  legacy_id text check (legacy_id is null or char_length(legacy_id) <= 60),
  version integer not null default 1,
  created_by uuid references public.profiles (id),
  updated_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (state = 'activo' or char_length(coalesce(void_reason, '')) >= 3)
);
create index discounts_aux_periodo_idx on public.discounts_applied (auxiliary_id, period);

-- ---------- 7. Auditoría (solo crece) ----------
create table public.audit_log (
  id bigint generated always as identity primary key,
  entity text not null check (entity in ('shift', 'work_order', 'discount')),
  entity_id uuid not null,
  auxiliary_id uuid not null references public.profiles (id),
  actor_id uuid references public.profiles (id),
  action text not null,
  old_status text,
  new_status text,
  changes jsonb not null default '{}'::jsonb,   -- { campo: { antes, despues } }
  comment text,
  created_at timestamptz not null default now()
);
create index audit_log_entidad_idx on public.audit_log (entity, entity_id, created_at);
create index audit_log_aux_idx on public.audit_log (auxiliary_id, created_at desc);

-- ---------- 8. Notificaciones ----------
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  recipient_id uuid not null references public.profiles (id),
  actor_id uuid references public.profiles (id),
  work_order_id uuid references public.work_orders (id),
  kind text not null check (kind in ('validada', 'no_validada', 'corregida', 'comentario', 'reabierta')),
  message text not null,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_dest_idx on public.notifications (recipient_id, created_at desc);
create index notifications_no_leidas_idx on public.notifications (recipient_id) where read_at is null;

-- =========================================================
-- 9. Funciones de apoyo para las políticas (RLS)
-- =========================================================
create function public.my_role()
returns public.app_role
language sql stable security definer set search_path = ''
as $$
  select p.role from public.profiles p where p.id = auth.uid() and p.active
$$;

-- ¿Puedo ver los datos de este auxiliar? (soy él, su coordinador vigente o admin)
create function public.can_see_auxiliary(p_aux uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select p_aux = auth.uid()
      or exists (
           select 1 from public.coordinator_auxiliaries ca
           where ca.coordinator_id = auth.uid()
             and ca.auxiliary_id = p_aux
             and ca.valid_from <= current_date
             and (ca.valid_to is null or ca.valid_to >= current_date))
      or public.my_role() = 'admin'
$$;

-- ¿Este perfil es mi coordinador vigente? (para mostrar su nombre al AV)
create function public.is_my_coordinator(p_coord uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.coordinator_auxiliaries ca
    where ca.auxiliary_id = auth.uid()
      and ca.coordinator_id = p_coord
      and (ca.valid_to is null or ca.valid_to >= current_date))
$$;

-- Diferencias entre dos versiones de un registro: { campo: { antes, despues } }
create function public.jsonb_diff(p_old jsonb, p_new jsonb)
returns jsonb
language sql immutable set search_path = ''
as $$
  select coalesce(jsonb_object_agg(k, jsonb_build_object('antes', p_old -> k, 'despues', p_new -> k)), '{}'::jsonb)
  from (select jsonb_object_keys(p_new) as k union select jsonb_object_keys(p_old)) claves
  where (p_old -> k) is distinct from (p_new -> k)
    and k not in ('updated_at', 'updated_by', 'version')
$$;

-- =========================================================
-- 10. Triggers de reglas (se ejecutan como quien llama)
-- =========================================================
-- current_user = 'authenticated' → viene de la app y se aplican las reglas
-- del AV. Dentro de review_work_order (security definer) current_user es
-- el dueño de la función, que ya hizo sus propias validaciones.

create function public.tg_assignment_roles()
returns trigger language plpgsql set search_path = '' as $$
begin
  if (select role from public.profiles where id = new.coordinator_id) is distinct from 'cv' then
    raise exception 'coordinator_id debe ser un coordinador (cv)';
  end if;
  if (select role from public.profiles where id = new.auxiliary_id) is distinct from 'av' then
    raise exception 'auxiliary_id debe ser un auxiliar (av)';
  end if;
  return new;
end $$;
create trigger assignment_roles before insert or update on public.coordinator_auxiliaries
  for each row execute function public.tg_assignment_roles();

-- Común a turnos, OT y descuentos: dueño, versión y fechas de control
create function public.tg_owned_record()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.version := 1;
    new.created_at := now();
    new.updated_at := now();
    new.state := 'activo';
    new.void_reason := null;
    if current_user = 'authenticated' then
      if public.my_role() is distinct from 'av' then
        raise exception 'Solo un auxiliar registra sus propios datos' using errcode = '42501';
      end if;
      new.auxiliary_id := auth.uid();
      new.created_by := auth.uid();
    end if;
  else
    if old.state = 'anulado' then
      raise exception 'Un registro anulado no se puede modificar';
    end if;
    if new.id <> old.id or new.auxiliary_id <> old.auxiliary_id
       or new.created_by is distinct from old.created_by or new.created_at <> old.created_at then
      raise exception 'No se puede cambiar el dueño ni los datos de creación';
    end if;
    new.version := old.version + 1;
    new.updated_at := now();
    new.updated_by := auth.uid();
  end if;
  return new;
end $$;

create function public.tg_shift_rules()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.shift_date > (now() at time zone 'America/Guayaquil')::date then
    raise exception 'La fecha del turno no puede ser futura';
  end if;
  if new.result = 'no_cuadrada' and new.legacy_id is null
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

create function public.tg_work_order_rules()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_dueno_turno uuid;
begin
  if current_user = 'authenticated' then
    if tg_op = 'INSERT' then
      -- Toda OT nace pendiente, sin revisión (también las importadas de 1.5.x)
      new.status := 'pendiente';
      new.corrected := false;
      new.coordinator_comment := '';
      new.reviewed_by := null;
      new.reviewed_at := null;
    else
      if old.status <> 'pendiente' then
        raise exception 'Tu coordinador ya revisó esta OT: ya no se puede modificar';
      end if;
      if new.status is distinct from old.status
         or new.corrected is distinct from old.corrected
         or new.coordinator_comment is distinct from old.coordinator_comment
         or new.reviewed_by is distinct from old.reviewed_by
         or new.reviewed_at is distinct from old.reviewed_at then
        raise exception 'Solo el coordinador puede cambiar el estado o el comentario' using errcode = '42501';
      end if;
    end if;
  end if;
  if new.ot_date > (now() at time zone 'America/Guayaquil')::date then
    raise exception 'La fecha de la OT no puede ser futura';
  end if;
  if new.shift_id is not null then
    select s.auxiliary_id into v_dueno_turno from public.shifts s where s.id = new.shift_id;
    if v_dueno_turno is distinct from new.auxiliary_id then
      raise exception 'El turno ligado no pertenece a este auxiliar';
    end if;
  end if;
  return new;
end $$;

-- Auditoría: una fila por cada alta o cambio (security definer: escribe
-- en audit_log aunque la app no tenga permiso sobre esa tabla)
create function public.tg_audit()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_old jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) end;
  v_new jsonb := to_jsonb(new);
  v_accion text := nullif(current_setting('app.audit_action', true), '');
begin
  if v_accion is null then
    v_accion := case
      when tg_op = 'INSERT' then 'creado'
      when v_old ->> 'state' = 'activo' and v_new ->> 'state' = 'anulado' then 'anulado'
      else 'editado' end;
  end if;
  insert into public.audit_log (entity, entity_id, auxiliary_id, actor_id, action,
                                old_status, new_status, changes, comment)
  values (tg_argv[0], new.id, new.auxiliary_id, auth.uid(), v_accion,
          v_old ->> 'status', v_new ->> 'status',
          case when tg_op = 'INSERT' then '{}'::jsonb else public.jsonb_diff(v_old, v_new) end,
          coalesce(nullif(current_setting('app.audit_comment', true), ''), v_new ->> 'void_reason'));
  return null;
end $$;

create trigger shifts_owned before insert or update on public.shifts
  for each row execute function public.tg_owned_record();
create trigger shifts_rules before insert or update on public.shifts
  for each row execute function public.tg_shift_rules();
create trigger shifts_audit after insert or update on public.shifts
  for each row execute function public.tg_audit('shift');

create trigger work_orders_owned before insert or update on public.work_orders
  for each row execute function public.tg_owned_record();
create trigger work_orders_rules before insert or update on public.work_orders
  for each row execute function public.tg_work_order_rules();
create trigger work_orders_audit after insert or update on public.work_orders
  for each row execute function public.tg_audit('work_order');

create trigger discounts_owned before insert or update on public.discounts_applied
  for each row execute function public.tg_owned_record();
create trigger discounts_audit after insert or update on public.discounts_applied
  for each row execute function public.tg_audit('discount');

-- Notificaciones: la app solo puede cambiar read_at
create function public.tg_notification_read_only()
returns trigger language plpgsql set search_path = '' as $$
begin
  if current_user = 'authenticated' and (
       new.recipient_id <> old.recipient_id or new.actor_id is distinct from old.actor_id
       or new.work_order_id is distinct from old.work_order_id or new.kind <> old.kind
       or new.message <> old.message or new.created_at <> old.created_at) then
    raise exception 'Solo se puede marcar la notificación como leída o no leída' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger notifications_read_only before update on public.notifications
  for each row execute function public.tg_notification_read_only();

-- =========================================================
-- 11. Revisión de OT por el coordinador (única vía para cambiar estado)
-- =========================================================
-- p_corrections: solo estos campos → amount_cents, difference_type,
-- incident_type, ot_date, shift_id, reason. Ej: {"amount_cents": 45}
create function public.review_work_order(
  p_id uuid,
  p_status public.ot_status,
  p_comment text,
  p_expected_version integer,
  p_corrections jsonb default '{}'::jsonb
)
returns public.work_orders
language plpgsql security definer set search_path = ''
as $$
declare
  v public.work_orders;
  r public.work_orders;
  v_corrige boolean := coalesce(p_corrections, '{}'::jsonb) <> '{}'::jsonb;
  v_accion text;
  v_tipo text;
  v_mensaje text;
begin
  if public.my_role() is distinct from 'cv' and public.my_role() is distinct from 'admin' then
    raise exception 'Solo un coordinador puede revisar OT' using errcode = '42501';
  end if;
  select * into v from public.work_orders where id = p_id for update;
  if not found or not public.can_see_auxiliary(v.auxiliary_id) or v.auxiliary_id = auth.uid() then
    raise exception 'OT no encontrada o el auxiliar no está a tu cargo' using errcode = '42501';
  end if;
  if v.state <> 'activo' then
    raise exception 'La OT está anulada';
  end if;
  if v.version <> p_expected_version then
    raise exception 'La OT cambió mientras la revisabas: vuelve a abrirla' using errcode = '40001';
  end if;
  if (coalesce(p_corrections, '{}'::jsonb)
      - array['amount_cents', 'difference_type', 'incident_type', 'ot_date', 'shift_id', 'reason']) <> '{}'::jsonb then
    raise exception 'Hay campos que no se pueden corregir';
  end if;
  if char_length(coalesce(p_comment, '')) > 1000 then
    raise exception 'El comentario es demasiado largo';
  end if;

  v_accion := case
    when v_corrige then 'corregida'
    when p_status <> v.status then p_status::text
    else 'comentario' end;
  if v_accion = 'comentario' and coalesce(p_comment, '') = '' then
    raise exception 'No hay cambios que guardar';
  end if;

  perform set_config('app.audit_action', v_accion, true);
  perform set_config('app.audit_comment', coalesce(p_comment, ''), true);

  update public.work_orders set
    amount_cents    = coalesce((p_corrections ->> 'amount_cents')::integer, amount_cents),
    difference_type = coalesce((p_corrections ->> 'difference_type')::public.difference_type, difference_type),
    incident_type   = coalesce(p_corrections ->> 'incident_type', incident_type),
    ot_date         = coalesce((p_corrections ->> 'ot_date')::date, ot_date),
    shift_id        = case when p_corrections ? 'shift_id'
                           then nullif(p_corrections ->> 'shift_id', '')::uuid else shift_id end,
    reason          = coalesce(p_corrections ->> 'reason', reason),
    status          = p_status,
    corrected       = corrected or v_corrige,
    coordinator_comment = coalesce(p_comment, coordinator_comment),
    reviewed_by     = case when p_status = 'pendiente' then null else auth.uid() end,
    reviewed_at     = case when p_status = 'pendiente' then null else now() end
  where id = p_id
  returning * into r;

  perform set_config('app.audit_action', '', true);
  perform set_config('app.audit_comment', '', true);

  v_tipo := case
    when v_corrige then 'corregida'
    when p_status <> v.status and p_status = 'pendiente' then 'reabierta'
    when p_status <> v.status then p_status::text
    else 'comentario' end;
  v_mensaje := case v_tipo
    when 'validada'    then 'Tu OT ' || r.number || ' ha sido validada'
    when 'no_validada' then 'Tu OT ' || r.number || ' no ha sido validada'
    when 'corregida'   then 'Tu OT ' || r.number || ' ha sido corregida por tu coordinador'
    when 'reabierta'   then 'Tu OT ' || r.number || ' volvió a revisión'
    else 'Tu coordinador ha agregado una observación a tu OT ' || r.number end;

  insert into public.notifications (recipient_id, actor_id, work_order_id, kind, message)
  values (r.auxiliary_id, auth.uid(), r.id, v_tipo, v_mensaje);

  return r;
end $$;

-- =========================================================
-- 12. Seguridad: RLS y permisos
-- =========================================================
alter table public.profiles enable row level security;
alter table public.coordinator_auxiliaries enable row level security;
alter table public.stations enable row level security;
alter table public.shifts enable row level security;
alter table public.work_orders enable row level security;
alter table public.discounts_applied enable row level security;
alter table public.audit_log enable row level security;
alter table public.notifications enable row level security;

-- Sin sesión (anon) no se accede a nada
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
-- Nada se borra desde la app
revoke delete, truncate on all tables in schema public from authenticated;
-- Tablas que la app solo LEE
revoke insert, update on public.profiles, public.coordinator_auxiliaries,
  public.stations, public.audit_log from authenticated;
-- Notificaciones: la app solo cambia read_at
revoke insert, update on public.notifications from authenticated;
grant update (read_at) on public.notifications to authenticated;

-- Funciones: nadie las llama sin sesión
revoke execute on all functions in schema public from public, anon;
grant execute on function public.my_role(), public.can_see_auxiliary(uuid),
  public.is_my_coordinator(uuid) to authenticated;
grant execute on function public.review_work_order(uuid, public.ot_status, text, integer, jsonb) to authenticated;

-- Perfiles: el mío, los de mis auxiliares y el de mi coordinador
create policy profiles_select on public.profiles for select to authenticated
  using (id = (select auth.uid()) or public.can_see_auxiliary(id) or public.is_my_coordinator(id));

create policy assignments_select on public.coordinator_auxiliaries for select to authenticated
  using (coordinator_id = (select auth.uid()) or auxiliary_id = (select auth.uid())
         or (select public.my_role()) = 'admin');

create policy stations_select on public.stations for select to authenticated using (true);

-- Turnos, OT y descuentos: el AV ve y escribe lo suyo; el CV solo ve los
-- de sus auxiliares (y revisa OT con review_work_order)
create policy shifts_select on public.shifts for select to authenticated
  using (public.can_see_auxiliary(auxiliary_id));
create policy shifts_insert on public.shifts for insert to authenticated
  with check (auxiliary_id = (select auth.uid()));
create policy shifts_update on public.shifts for update to authenticated
  using (auxiliary_id = (select auth.uid())) with check (auxiliary_id = (select auth.uid()));

create policy work_orders_select on public.work_orders for select to authenticated
  using (public.can_see_auxiliary(auxiliary_id));
create policy work_orders_insert on public.work_orders for insert to authenticated
  with check (auxiliary_id = (select auth.uid()));
create policy work_orders_update on public.work_orders for update to authenticated
  using (auxiliary_id = (select auth.uid())) with check (auxiliary_id = (select auth.uid()));

create policy discounts_select on public.discounts_applied for select to authenticated
  using (public.can_see_auxiliary(auxiliary_id));
create policy discounts_insert on public.discounts_applied for insert to authenticated
  with check (auxiliary_id = (select auth.uid()));
create policy discounts_update on public.discounts_applied for update to authenticated
  using (auxiliary_id = (select auth.uid())) with check (auxiliary_id = (select auth.uid()));

create policy audit_select on public.audit_log for select to authenticated
  using (public.can_see_auxiliary(auxiliary_id));

create policy notifications_select on public.notifications for select to authenticated
  using (recipient_id = (select auth.uid()));
create policy notifications_update on public.notifications for update to authenticated
  using (recipient_id = (select auth.uid())) with check (recipient_id = (select auth.uid()));

-- Tiempo real solo para notificaciones (respeta las políticas de arriba)
alter publication supabase_realtime add table public.notifications;
