begin;

alter table public.listings add column gabai_revision integer not null default 0;

-- Keep administrative history when a contributor deletes their only draft.
create table app_private.shul_gabai_events (
  id uuid primary key default gen_random_uuid(),
  listing_id uuid not null,
  actor_id uuid not null,
  previous_owner_id uuid,
  next_owner_id uuid,
  action text not null check (action in ('assign', 'rename', 'remove')),
  created_at timestamptz not null default now()
);
create index shul_gabai_events_listing on app_private.shul_gabai_events(listing_id, created_at);

create table app_private.shul_gabai_invite_limits (
  actor_id uuid primary key references public.profiles(id) on delete cascade,
  last_requested_at timestamptz not null
);

-- Include ownership changes from foreign-key actions in stale-write checks.
create function app_private.bump_gabai_revision() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.owner_id is distinct from old.owner_id then
    new.gabai_revision := old.gabai_revision + 1;
  end if;
  return new;
end $$;
create trigger bump_gabai_revision before update of owner_id on public.listings
for each row execute function app_private.bump_gabai_revision();

create function app_private.require_gabai_admin() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare actor uuid := app_private.require_user();
begin
  if not app_private.is_admin() then
    raise exception 'Administrator access required.' using errcode = '42501';
  end if;
  perform set_config('response.headers', '[{"Cache-Control":"private, no-store"}]', true);
  return actor;
end $$;

create function app_private.gabai_account(p_listing_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'revision', l.gabai_revision,
    'archived', l.visibility = 'archived',
    'account', case when p.id is not null then jsonb_build_object(
      'id', p.id,
      'name', p.display_name,
      'email', u.email,
      'verified', u.email_confirmed_at is not null,
      'isAdmin', p.role = 'admin'
    ) end
  )
  from public.listings l
  left join public.profiles p on p.id = l.owner_id
  left join auth.users u on u.id = p.id
  where l.id = p_listing_id and l.type = 'Shul'
$$;

create function public.admin_get_shul_gabai(p_listing_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare account jsonb;
begin
  perform app_private.require_gabai_admin();
  account := app_private.gabai_account(p_listing_id);
  if account is null then
    raise sqlstate 'PT404' using message = 'Shul listing unavailable.';
  end if;
  return account;
end $$;

create function app_private.gabai_login_email(p_email text) returns text
language plpgsql immutable set search_path = '' as $$
declare email text := lower(btrim(p_email));
begin
  if email is null or length(email) > 254 or email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' then
    raise exception 'Enter a valid Gabai email address.' using errcode = '22023';
  end if;
  return email;
end $$;

create function public.admin_update_shul_gabai(
  p_listing_id uuid, p_expected_revision integer, p_action text,
  p_name text default null, p_email text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := app_private.require_gabai_admin();
  shul public.listings;
  next_owner uuid;
  target_verified boolean;
  target_ready boolean;
  target_role text;
  target_email text;
  account_name text := btrim(p_name);
begin
  select * into shul from public.listings
    where id = p_listing_id and type = 'Shul' for update;
  if not found then
    raise sqlstate 'PT404' using message = 'Shul listing unavailable.';
  end if;
  if shul.gabai_revision is distinct from p_expected_revision then
    raise sqlstate 'PT409' using message = 'Gabai access changed. Reload the account and try again.';
  end if;

  if p_action = 'remove' then
    if shul.owner_id is null then
      return app_private.gabai_account(shul.id);
    end if;
  elsif p_action in ('assign', 'rename') then
    if shul.visibility = 'archived' and p_action = 'assign' then
      raise exception 'Restore this Shul before assigning a Gabai.' using errcode = '22023';
    end if;
    if account_name is null or account_name = '' or length(account_name) > 200 then
      raise exception 'Enter a Gabai name of up to 200 characters.' using errcode = '22023';
    end if;

    if p_action = 'assign' then
      target_email := app_private.gabai_login_email(p_email);
      begin
        select u.id, u.email_confirmed_at is not null,
          u.invited_at is null or nullif(u.encrypted_password, '') is not null
        into strict next_owner, target_verified, target_ready
        from auth.users u where lower(u.email) = target_email for share;
      exception
        when no_data_found then
          raise sqlstate 'PT422' using message = 'No account uses this email. Send an invitation first.';
        when too_many_rows then
          raise sqlstate 'PT409' using message = 'Multiple accounts use this email. Use another address.';
      end;
      if not target_verified or not target_ready then
        raise sqlstate 'PT422' using message = 'The new Gabai must finish setting up their account before you can assign access.';
      end if;
      if next_owner = shul.owner_id then
        raise exception 'This email already belongs to the assigned Gabai. Use Edit name to update the profile.' using errcode = '22023';
      end if;
    else
      next_owner := shul.owner_id;
    end if;

    select role into target_role from public.profiles where id = next_owner for update;
    if target_role is distinct from 'contributor' then
      raise exception 'Gabai login changes require a contributor account.' using errcode = '42501';
    end if;
    update public.profiles set display_name = account_name, updated_at = now()
      where id = next_owner;
  else
    raise exception 'Invalid Gabai account action.' using errcode = '22023';
  end if;

  if p_action = 'rename' then
    update public.listings set gabai_revision = gabai_revision + 1 where id = shul.id;
  else
    update public.listings set owner_id = next_owner where id = shul.id;
  end if;

  insert into app_private.shul_gabai_events(listing_id, actor_id, previous_owner_id, next_owner_id, action)
    values(shul.id, actor, shul.owner_id, next_owner, p_action);

  return app_private.gabai_account(shul.id);
end $$;

-- Called with the requesting administrator's JWT, before any Auth Admin call.
create function public.admin_check_shul_gabai_invite(
  p_listing_id uuid, p_expected_revision integer, p_email text
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := app_private.require_gabai_admin();
  target_email text := app_private.gabai_login_email(p_email);
  shul public.listings;
begin
  select * into shul from public.listings where id = p_listing_id and type = 'Shul' for share;
  if not found then
    raise sqlstate 'PT404' using message = 'Shul listing unavailable.';
  end if;
  if shul.gabai_revision is distinct from p_expected_revision then
    raise sqlstate 'PT409' using message = 'Gabai access changed. Reload the account and try again.';
  end if;
  if shul.visibility = 'archived' then
    raise exception 'Restore this Shul before assigning a Gabai.' using errcode = '22023';
  end if;
  if exists (select 1 from auth.users u where lower(u.email) = target_email and u.email_confirmed_at is not null) then
    raise sqlstate 'PT409' using message = 'This email already has a verified account. Use Assign Gabai.';
  end if;
  if exists (
    select 1 from auth.users u where lower(u.email) = target_email
      and (u.id = shul.owner_id or u.invited_at is null or nullif(u.encrypted_password, '') is not null)
  ) then
    raise sqlstate 'PT409' using message = 'An account already uses this email. Ask its owner to finish verifying it.';
  end if;

  insert into app_private.shul_gabai_invite_limits as limits (actor_id, last_requested_at)
    values(actor, clock_timestamp())
    on conflict (actor_id) do update set last_requested_at = excluded.last_requested_at
    where limits.last_requested_at <= clock_timestamp() - interval '1 minute';
  if not found then
    raise sqlstate 'PT429' using message = 'Please wait a minute before requesting another email, then try again.';
  end if;
end $$;

-- A legacy import retry must also honor current ownership after a handover.
do $patch$
declare
  writer constant regprocedure := 'app_private.save_listing(jsonb,uuid,uuid,timestamptz,boolean,text)'::regprocedure;
  source text := pg_get_functiondef(writer);
  previous constant text := $old$     select * into l from public.listings where legacy_owner_id=uid and legacy_id=p_legacy_id;
     if found then return app_private.snapshot((select id from public.listing_versions where listing_id=l.id order by version_number desc limit 1)); end if;$old$;
  guarded constant text := $new$     select * into l from public.listings where legacy_owner_id=uid and legacy_id=p_legacy_id for share;
     if found then
       if l.owner_id is distinct from uid then raise exception 'You do not own this listing.' using errcode='42501'; end if;
       return app_private.snapshot((select id from public.listing_versions where listing_id=l.id order by version_number desc limit 1));
     end if;$new$;
begin
  if (length(source) - length(replace(source, previous, ''))) <> length(previous) then
    raise exception 'Contributor save function does not match the expected legacy import path';
  end if;
  execute replace(source, previous, guarded);
end
$patch$;

revoke all on function app_private.bump_gabai_revision(), app_private.require_gabai_admin(),
  app_private.gabai_account(uuid), app_private.gabai_login_email(text) from public, anon, authenticated;
revoke all on function public.admin_get_shul_gabai(uuid),
  public.admin_update_shul_gabai(uuid, integer, text, text, text),
  public.admin_check_shul_gabai_invite(uuid, integer, text) from public, anon, authenticated;
grant execute on function public.admin_get_shul_gabai(uuid),
  public.admin_update_shul_gabai(uuid, integer, text, text, text),
  public.admin_check_shul_gabai_invite(uuid, integer, text) to authenticated;
notify pgrst, 'reload schema';

commit;
