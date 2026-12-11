-- =========================================================
-- PWA-Control · Plantillas para ADMINISTRAR CUENTAS
-- =========================================================
-- Quién: SOLO el administrador, en Supabase → SQL Editor.
--        (la app NUNCA puede crear cuentas: no tiene permiso)
-- Cómo:  copia UN bloque, cambia los valores marcados con  ◄  y ejecútalo.
-- OJO:   este archivo está en un repositorio PÚBLICO. No guardes aquí
--        nombres, cédulas ni contraseñas reales: escríbelos solo en el
--        editor de Supabase, al momento de ejecutar.
--
-- El usuario entra a la app con su USUARIO (ej. "mtorres") y su
-- contraseña. Por dentro, Supabase usa un correo interno que no existe:
-- "mtorres@pwa-control.invalid".
-- =========================================================


-- ---------------------------------------------------------
-- 1. CREAR UNA CUENTA (auxiliar o coordinador)
-- ---------------------------------------------------------
do $$
declare
  v_usuario    text := 'usuario_aqui';          -- ◄ minúsculas, números, . _ -  (3 a 40)
  v_nombre     text := 'Nombre Completo Aqui';  -- ◄ como aparecerá en la app
  v_rol        public.app_role := 'av';         -- ◄ 'av' auxiliar · 'cv' coordinador
  v_contrasena text := 'ContraseñaTemporal';    -- ◄ mínimo 8; entrégala en persona
  v_id uuid := gen_random_uuid();
  v_correo text;
begin
  v_usuario := lower(trim(v_usuario));
  v_correo := v_usuario || '@pwa-control.invalid';
  if v_usuario !~ '^[a-z0-9._-]{3,40}$' then raise exception 'Usuario no válido: %', v_usuario; end if;
  if char_length(v_contrasena) < 8 then raise exception 'La contraseña debe tener al menos 8 caracteres'; end if;
  if exists (select 1 from auth.users where email = v_correo) then raise exception 'Ya existe el usuario %', v_usuario; end if;

  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change_token_new, email_change)
  values ('00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', v_correo,
    extensions.crypt(v_contrasena, extensions.gen_salt('bf')), now(),
    '{"provider":"email","providers":["email"]}', '{}', now(), now(), '', '', '', '');
  insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), v_id, v_id::text,
    jsonb_build_object('sub', v_id::text, 'email', v_correo, 'email_verified', true), 'email', now(), now(), now());
  insert into public.profiles (id, username, full_name, role) values (v_id, v_usuario, trim(v_nombre), v_rol);

  raise notice 'Cuenta creada: % (%) · rol %', v_usuario, v_nombre, v_rol;
end $$;


-- ---------------------------------------------------------
-- 2. ASIGNAR UN AUXILIAR A SU COORDINADOR
--    Si ya tenía otro coordinador, esa asignación se cierra (queda en
--    el historial: no se borra).
--    (Si la anterior empezó HOY, el coordinador anterior lo sigue viendo
--    hasta medianoche.)
-- ---------------------------------------------------------
do $$
declare
  v_auxiliar    text := 'usuario_auxiliar';     -- ◄
  v_coordinador text := 'usuario_coordinador';  -- ◄
  v_av uuid; v_cv uuid;
begin
  select id into v_av from public.profiles where username = lower(trim(v_auxiliar)) and role = 'av';
  select id into v_cv from public.profiles where username = lower(trim(v_coordinador)) and role = 'cv';
  if v_av is null then raise exception 'No hay un auxiliar con usuario %', v_auxiliar; end if;
  if v_cv is null then raise exception 'No hay un coordinador con usuario %', v_coordinador; end if;

  update public.coordinator_auxiliaries
     set valid_to = greatest(valid_from, current_date - 1)
   where auxiliary_id = v_av and valid_to is null and coordinator_id <> v_cv;
  if not exists (select 1 from public.coordinator_auxiliaries
                 where auxiliary_id = v_av and coordinator_id = v_cv and valid_to is null) then
    insert into public.coordinator_auxiliaries (coordinator_id, auxiliary_id) values (v_cv, v_av);
  end if;
  raise notice 'Auxiliar % asignado a %', v_auxiliar, v_coordinador;
end $$;


-- ---------------------------------------------------------
-- 3. CAMBIAR LA CONTRASEÑA (olvido)
-- ---------------------------------------------------------
do $$
declare
  v_usuario    text := 'usuario_aqui';        -- ◄
  v_contrasena text := 'NuevaContraseña';     -- ◄ mínimo 8
begin
  if char_length(v_contrasena) < 8 then raise exception 'La contraseña debe tener al menos 8 caracteres'; end if;
  update auth.users set encrypted_password = extensions.crypt(v_contrasena, extensions.gen_salt('bf')), updated_at = now()
   where email = lower(trim(v_usuario)) || '@pwa-control.invalid';
  if not found then raise exception 'No existe el usuario %', v_usuario; end if;
  raise notice 'Contraseña cambiada para %', v_usuario;
end $$;


-- ---------------------------------------------------------
-- 4. DESACTIVAR una cuenta (deja de trabajar en la empresa)
--    NO borra nada: sus turnos, OT e historial se conservan.
--    - active = false → la base le niega los datos AL MOMENTO
--    - banned_until   → ya no puede iniciar sesión ni renovarla
--    Para REACTIVAR: active = true y banned_until = null.
-- ---------------------------------------------------------
do $$
declare
  v_usuario text := 'usuario_aqui';  -- ◄
  v_id uuid;
begin
  select id into v_id from public.profiles where username = lower(trim(v_usuario));
  if v_id is null then raise exception 'No existe el usuario %', v_usuario; end if;
  update public.profiles set active = false where id = v_id;
  update auth.users set banned_until = 'infinity' where id = v_id;
  raise notice 'Cuenta desactivada: %', v_usuario;
end $$;


-- ---------------------------------------------------------
-- 5. VER las cuentas y quién coordina a quién (solo lectura)
-- ---------------------------------------------------------
select p.username as usuario, p.full_name as nombre, p.role as rol, p.active as activa,
       c.username as coordinador, ca.valid_from as desde
from public.profiles p
left join public.coordinator_auxiliaries ca on ca.auxiliary_id = p.id and ca.valid_to is null
left join public.profiles c on c.id = ca.coordinator_id
order by p.role desc, c.username nulls first, p.full_name;
