-- Mini-CRM · WhatsApp: un número de Kapso por cuenta, con su secreto de webhook.
-- La Edge Function `whatsapp` valida la firma, busca o crea el cliente por teléfono
-- con canal «WhatsApp» y guarda el mensaje como una nota (actividad).
create table public.whatsapp_numeros (
  id bigint generated always as identity primary key,
  cuenta_id bigint not null references public.cuentas (id) on delete restrict,
  numero text not null check (btrim(numero) <> '' and length(numero) <= 40),
  kapso_numero_id text,
  webhook_secreto text not null check (btrim(webhook_secreto) <> ''),
  activo boolean not null default true,
  ultima_conexion timestamptz,
  ultimo_error text,
  creada_en timestamptz not null default now(),
  actualizada_en timestamptz not null default now(),
  constraint whatsapp_numeros_numero_key unique (cuenta_id, numero)
);

create index whatsapp_numeros_cuenta_idx on public.whatsapp_numeros (cuenta_id);
create index whatsapp_numeros_numero_idx on public.whatsapp_numeros (numero);

alter table public.whatsapp_numeros enable row level security;

create policy aislar_cuenta on public.whatsapp_numeros as restrictive
  for all to authenticated
  using (cuenta_id = (select public.mi_cuenta()))
  with check (cuenta_id = (select public.mi_cuenta()));
grant select on public.whatsapp_numeros to authenticated;

-- La Edge Function `whatsapp` lee y escribe esta tabla con clave de servicio:
-- no hay política para anon ni para authenticated directamente.
revoke all on table public.whatsapp_numeros from public, anon, authenticated;

-- Solo la Edge Function `whatsapp` (clave de servicio) puede insertar/actualizar.
-- La UI de la plataforma lee para mostrar estado de conexión.
create policy whatsapp_numero_select on public.whatsapp_numeros
  for select to authenticated
  using (cuenta_id = (select public.mi_cuenta()) or (select public.es_plataforma()));

-- Helper: cuenta del número entrante (sin sesión: clave de servicio => cuenta principal)
create function public.whatsapp_numero_cuenta(p_numero text)
returns bigint
language sql stable security definer
set search_path = ''
as $$
  select w.cuenta_id
  from public.whatsapp_numeros w
  where w.numero = p_numero and w.activo
  limit 1;
$$;
revoke all on function public.whatsapp_numero_cuenta(text) from public, anon, authenticated;
grant execute on function public.whatsapp_numero_cuenta(text) to authenticated;
