-- ============================================================================
-- Marca por cuenta: logo y color propios de cada empresa
-- ============================================================================
-- La plataforma (es_plataforma()) le pone a cada cuenta su color y su logo, y todos los usuarios de esa cuenta
-- ven el CRM con esa identidad. Sin marca (null), el CRM usa los colores y el logo de Dealflow.
--  · marca_color: «#rrggbb» en minúscula.
--  · marca_logo: ruta del archivo dentro del bucket público «marcas», siempre «<cuenta_id>/<nombre>.<png|jpg|webp>».
-- Las columnas se leen con el select que ya tienen los usuarios sobre `cuentas` (grant de tabla + cuentas_select:
-- cada uno la suya, la plataforma todas). Se escriben solo con cuenta_marca_guardar (authenticated no tiene
-- update sobre `cuentas`).

alter table public.cuentas
  add column marca_color text
    constraint cuentas_marca_color_valido check (marca_color ~ '^#[0-9a-f]{6}$'),
  add column marca_logo text
    constraint cuentas_marca_logo_valido check (
      marca_logo ~ '^[0-9]+/[A-Za-z0-9_-]{1,64}\.(png|jpg|webp)$'
      and split_part(marca_logo, '/', 1) = id::text
    );

-- ----------------------------------------------------------------------------
-- Bucket «marcas»: público (el <img> lo carga directo; los logos no son secretos). Sin SVG: puede traer scripts.
-- Solo la plataforma sube, reemplaza, lista o borra, y solo en la carpeta de una cuenta que existe y con el mismo
-- formato que acepta marca_logo. La lectura de los archivos es por la URL pública, sin políticas.
-- ----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('marcas', 'marcas', true, 524288, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Listar y leer por la API (el upsert y el borrado de Storage también la necesitan): solo la plataforma
create policy marcas_select on storage.objects
  for select to authenticated
  using (bucket_id = 'marcas' and (select public.es_plataforma()));
create policy marcas_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'marcas'
    and (select public.es_plataforma())
    and name ~ '^[0-9]+/[A-Za-z0-9_-]{1,64}\.(png|jpg|webp)$'
    and exists (select 1 from public.cuentas c where c.id::text = split_part(name, '/', 1))
  );
create policy marcas_update on storage.objects
  for update to authenticated
  using (bucket_id = 'marcas' and (select public.es_plataforma()))
  with check (
    bucket_id = 'marcas'
    and (select public.es_plataforma())
    and name ~ '^[0-9]+/[A-Za-z0-9_-]{1,64}\.(png|jpg|webp)$'
    and exists (select 1 from public.cuentas c where c.id::text = split_part(name, '/', 1))
  );
create policy marcas_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'marcas' and (select public.es_plataforma()));

-- ----------------------------------------------------------------------------
-- Guardar la marca de una cuenta (solo la plataforma)
-- ----------------------------------------------------------------------------
-- p_color: «#RRGGBB» (se guarda en minúscula); null o '' = vuelve a los colores de Dealflow.
-- p_logo: ruta dentro del bucket «marcas», «<p_cuenta_id>/<nombre>.<png|jpg|webp>»; null o '' = sin logo.
-- No comprueba que el archivo exista (se sube antes desde la pantalla). Devuelve {marca_color, marca_logo}.
create function public.cuenta_marca_guardar(p_cuenta_id bigint, p_color text, p_logo text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_color text := nullif(lower(btrim(coalesce(p_color, ''))), '');
  v_logo text := nullif(btrim(coalesce(p_logo, '')), '');
  v_fila public.cuentas;
begin
  if not public.es_plataforma() then
    raise exception 'Solo el administrador de Dealflow puede cambiar la marca' using errcode = '42501';
  end if;
  if p_cuenta_id is null or not exists (select 1 from public.cuentas c where c.id = p_cuenta_id) then
    raise exception 'La cuenta no existe' using errcode = '22023';
  end if;
  if v_color is not null and v_color !~ '^#[0-9a-f]{6}$' then
    raise exception 'El color tiene que ser de la forma #RRGGBB' using errcode = '22023';
  end if;
  if v_logo is not null and (
       v_logo !~ '^[0-9]+/[A-Za-z0-9_-]{1,64}\.(png|jpg|webp)$'
       or split_part(v_logo, '/', 1) <> p_cuenta_id::text
     ) then
    raise exception 'El logo tiene que ser un archivo png, jpg o webp subido a la carpeta de esta cuenta'
      using errcode = '22023';
  end if;

  update public.cuentas
  set marca_color = v_color, marca_logo = v_logo, actualizada_en = now()
  where id = p_cuenta_id
  returning * into v_fila;

  return jsonb_build_object('marca_color', v_fila.marca_color, 'marca_logo', v_fila.marca_logo);
end;
$$;
revoke all on function public.cuenta_marca_guardar(bigint, text, text) from public, anon;
grant execute on function public.cuenta_marca_guardar(bigint, text, text) to authenticated;
