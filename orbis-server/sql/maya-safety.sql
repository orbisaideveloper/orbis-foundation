-- Private Foundation moderation schema. A shared database is allowed only when
-- the actual roles pass the cross-schema privilege preflight below.
-- Roles must already exist. Install under the dedicated NOLOGIN owner, never
-- the runtime or moderator roles. Grant database CREATE temporarily to the
-- owner to install the schema, then revoke it. Never alter unrelated grants.
begin;
do $$
declare target record;
begin
 if current_user <> 'maya_safety_owner' then
  raise exception 'MAYA_SAFETY_OWNER_REQUIRED';
 end if;
 if (select count(*) from pg_roles where rolname in
    ('maya_safety_owner','maya_report_api','maya_report_moderator')) <> 3 then
  raise exception 'MAYA_SAFETY_ROLES_REQUIRED';
 end if;
 for target in select oid,rolname,rolcanlogin,rolinherit,rolsuper,rolcreatedb,
  rolcreaterole,rolreplication,rolbypassrls from pg_roles
  where rolname in ('maya_safety_owner','maya_report_api','maya_report_moderator')
 loop
  if target.rolinherit or target.rolsuper or target.rolcreatedb or
     target.rolcreaterole or target.rolreplication or target.rolbypassrls or
     (target.rolname='maya_safety_owner' and target.rolcanlogin) or
     exists(select from pg_auth_members where member=target.oid) then
   raise exception 'MAYA_SAFETY_ROLE_NOT_ISOLATED: %',target.rolname;
  end if;
  if target.rolname<>'maya_safety_owner' and
     has_database_privilege(target.oid,current_database(),'CREATE') then
   raise exception 'MAYA_SAFETY_DATABASE_CREATE_DENIED: %',target.rolname;
  end if;
  if exists(select from pg_namespace n where n.nspname !~ '^pg_' and
    n.nspname<>'information_schema' and has_schema_privilege(target.oid,n.oid,'CREATE')) then
   raise exception 'MAYA_SAFETY_FOREIGN_SCHEMA_CREATE: %',target.rolname;
  end if;
  if exists(select from pg_class c join pg_namespace n on n.oid=c.relnamespace
    where n.nspname !~ '^pg_' and n.nspname<>'information_schema' and
    has_schema_privilege(target.oid,n.oid,'USAGE') and
    case
     when c.relkind in ('r','p','v','m','f') then
      has_table_privilege(target.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
       or has_any_column_privilege(target.oid,c.oid,'SELECT,INSERT,UPDATE,REFERENCES')
     when c.relkind='S' then has_sequence_privilege(target.oid,c.oid,'SELECT,USAGE,UPDATE')
     else false
    end) then
   raise exception 'MAYA_SAFETY_FOREIGN_RELATION_ACCESS: %',target.rolname;
  end if;
  if exists(select from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname !~ '^pg_' and n.nspname<>'information_schema' and
    p.prosecdef and has_schema_privilege(target.oid,n.oid,'USAGE') and
    has_function_privilege(target.oid,p.oid,'EXECUTE')) then
   raise exception 'MAYA_SAFETY_FOREIGN_DEFINER_ACCESS: %',target.rolname;
  end if;
 end loop;
end $$;
create schema maya_safety;
revoke all on schema maya_safety from public;
grant usage on schema maya_safety to maya_report_api, maya_report_moderator;
create function maya_safety.valid_subject(p_subject text) returns boolean
language sql immutable strict security invoker set search_path=pg_catalog as $$
 select p_subject ~ '^[a-f0-9]{64}$'
$$;
create table maya_safety.responses(
 id uuid primary key default gen_random_uuid(),
 subject text not null check(maya_safety.valid_subject(subject)),
 project text not null default 'orbis-maya' check(project='orbis-maya'),
 capability text not null check(capability in ('general.chat','dream.analysis','astro.interpretation')),
 created_at timestamptz not null default clock_timestamp(),
 expires_at timestamptz not null default clock_timestamp()+interval '30 days',
 report_id uuid unique,
 reason text check(reason in ('unsafe','abuse','privacy','misleading','other')),
 excerpt text check(length(btrim(excerpt)) between 1 and 500 and excerpt !~ '[[:cntrl:]]'),
 reported_at timestamptz, reviewed_at timestamptz,
 check((report_id is null)=(reason is null) and (report_id is null)=(reported_at is null)),
 check(report_id is not null or (excerpt is null and reviewed_at is null))
);
create index maya_response_expiry on maya_safety.responses(expires_at);
create index maya_response_owner on maya_safety.responses(subject,reported_at);
create table maya_safety.closed(subject text primary key check(maya_safety.valid_subject(subject)),
 proof uuid not null unique default gen_random_uuid(), closed_at timestamptz not null default clock_timestamp());
revoke all on all tables in schema maya_safety from public,maya_report_api,maya_report_moderator;
alter table maya_safety.responses enable row level security;
alter table maya_safety.closed enable row level security;

create function maya_safety.intake(p_subject text,p_cap text,p_id uuid,p_reason text,p_excerpt text)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
declare item maya_safety.responses;
begin
 if p_subject is null or not maya_safety.valid_subject(p_subject) or p_cap is null or
    p_cap not in ('general.chat','dream.analysis','astro.interpretation') or
    (p_id is null and p_reason is not null) or (p_reason is null and p_excerpt is not null)
 then raise exception 'INVALID'; end if;
 perform pg_advisory_xact_lock(hashtextextended('maya-safety:'||p_subject,0));
 if exists(select from maya_safety.closed where subject=p_subject) then return null; end if;
 if p_id is null then
   insert into maya_safety.responses(subject,capability) values(p_subject,p_cap) returning * into item;
   return to_jsonb(item.id);
 end if;
 select * into item from maya_safety.responses where id=p_id and subject=p_subject
   and capability=p_cap and expires_at>clock_timestamp() for update;
 if not found then return null; end if;
 if item.report_id is null then
   if p_reason is null then return null; end if;
   if (select count(*) from maya_safety.responses where subject=p_subject and reported_at>clock_timestamp()-interval '1 minute')>=10
   then raise exception using errcode='P0429',message='RATE_LIMITED'; end if;
   update maya_safety.responses set report_id=gen_random_uuid(),reason=p_reason,excerpt=p_excerpt,
     reported_at=clock_timestamp() where id=item.id returning * into item;
 end if;
 return jsonb_build_object('id',item.report_id,'state',case when item.reviewed_at is null then 'queued' else 'reviewed' end);
end $$;

create view maya_safety.queue with (security_barrier=true) as
 select report_id,capability,reason,excerpt,reported_at,expires_at from maya_safety.responses
 where report_id is not null and reviewed_at is null and expires_at>clock_timestamp();
revoke all on maya_safety.queue from public,maya_report_api,maya_report_moderator;
grant select on maya_safety.queue to maya_report_moderator;
create function maya_safety.mark_reviewed(p_report uuid) returns boolean
language plpgsql security definer set search_path=pg_catalog as $$
begin
 update maya_safety.responses set reviewed_at=clock_timestamp(),excerpt=null
 where report_id=p_report and reviewed_at is null and expires_at>clock_timestamp();
 return found;
end $$;
create function maya_safety.close_subject(p_subject text) returns uuid
language plpgsql security invoker set search_path=pg_catalog as $$
declare result uuid;
begin
 perform pg_advisory_xact_lock(hashtextextended('maya-safety:'||p_subject,0));
 insert into maya_safety.closed(subject) values(p_subject) on conflict do nothing;
 delete from maya_safety.responses where subject=p_subject;
 select proof into strict result from maya_safety.closed where subject=p_subject;
 return result;
end $$;
create function maya_safety.expire() returns void language sql security invoker set search_path=pg_catalog as $$
 delete from maya_safety.responses where expires_at<=clock_timestamp()
$$;
revoke all on all functions in schema maya_safety from public,maya_report_api,maya_report_moderator;
grant execute on function maya_safety.intake(text,text,uuid,text,text) to maya_report_api;
grant execute on function maya_safety.mark_reviewed(uuid) to maya_report_moderator;
commit;
