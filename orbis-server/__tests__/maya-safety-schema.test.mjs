// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';

const migration = await readFile(new URL('../sql/maya-safety.sql', import.meta.url), 'utf8');
const rollback = await readFile(new URL('../sql/maya-safety-rollback.sql', import.meta.url), 'utf8');
const owner = 'a'.repeat(64);
const other = 'b'.repeat(64);

it('fails closed on unsafe shared roles and isolates moderation from accounting', async () => {
  const db = new PGlite();
  const value = async (sql, params) => (await db.query(sql, params)).rows[0].v;
  const asSchemaOwner = async (sql) => {
    await db.exec('set role maya_safety_owner');
    await db.exec(sql);
    await db.exec('reset role');
  };
  const rejectInstall = async (message) => {
    await db.exec('set role maya_safety_owner');
    await expect(db.exec(migration)).rejects.toThrow(message);
    await db.exec('rollback; reset role');
    expect(await value("select to_regnamespace('maya_safety') is null v")).toBe(true);
  };
  const intake = (subject, id = null, reason = null, excerpt = null) =>
    value("select maya_safety.intake($1,'general.chat',$2,$3,$4) v", [subject, id, reason, excerpt]);
  try {
    await db.exec(`
      create role fixture_foundation nologin noinherit;
      create role maya_safety_owner nologin noinherit nobypassrls;
      create role maya_report_api login noinherit nobypassrls;
      create role maya_report_moderator login noinherit nobypassrls;
      create table public."FoundationFixturePayment"(id integer primary key,amount integer);
      insert into public."FoundationFixturePayment" values(1,500),(2,700);
      alter table public."FoundationFixturePayment" owner to fixture_foundation;
      alter table public."FoundationFixturePayment" enable row level security;
      revoke all on public."FoundationFixturePayment" from public;
      create schema fixture_extensions;
      revoke all on schema fixture_extensions from public;
      create view fixture_extensions.fixture_stats as select 1 as n;
      grant select on fixture_extensions.fixture_stats to public;
      grant create on database postgres to maya_safety_owner;
    `);
    await expect(db.exec(migration)).rejects.toThrow('MAYA_SAFETY_OWNER_REQUIRED');
    await db.exec('rollback');
    await db.exec('grant select(amount) on public."FoundationFixturePayment" to maya_report_api');
    await rejectInstall('MAYA_SAFETY_FOREIGN_RELATION_ACCESS');
    await db.exec('revoke select(amount) on public."FoundationFixturePayment" from maya_report_api');
    await db.exec('grant usage on schema fixture_extensions to maya_report_api');
    await rejectInstall('MAYA_SAFETY_FOREIGN_RELATION_ACCESS');
    await db.exec('revoke usage on schema fixture_extensions from maya_report_api');
    await db.exec("create function public.fixture_definer() returns int language sql security definer set search_path=pg_catalog as 'select 1'");
    await rejectInstall('MAYA_SAFETY_FOREIGN_DEFINER_ACCESS');
    await db.exec('drop function public.fixture_definer()');
    await db.exec('alter role maya_report_api inherit');
    await rejectInstall('MAYA_SAFETY_ROLE_NOT_ISOLATED');
    await db.exec('alter role maya_report_api noinherit');
    await db.exec('grant create on database postgres to maya_report_api');
    await rejectInstall('MAYA_SAFETY_DATABASE_CREATE_DENIED');
    await db.exec('revoke create on database postgres from maya_report_api');
    await db.exec('grant create on schema public to maya_report_moderator');
    await rejectInstall('MAYA_SAFETY_FOREIGN_SCHEMA_CREATE');
    await db.exec('revoke create on schema public from maya_report_moderator');
    await db.exec('grant fixture_foundation to maya_report_api');
    await rejectInstall('MAYA_SAFETY_ROLE_NOT_ISOLATED');
    await db.exec('revoke fixture_foundation from maya_report_api');
    await asSchemaOwner(migration);
    await db.exec('revoke create on database postgres from maya_safety_owner');
    await db.exec('set role maya_report_api');
    expect(await value('select current_user::text v')).toBe('maya_report_api');
    for (const statement of [
      'select * from public."FoundationFixturePayment"',
      'update public."FoundationFixturePayment" set amount=0',
      'select * from fixture_extensions.fixture_stats',
      'select * from maya_safety.responses',
      'select * from maya_safety.queue',
      'select maya_safety.mark_reviewed(null)',
    ]) await expect(db.exec(statement)).rejects.toThrow();
    expect(await value("select current_user='maya_report_api' and session_user='maya_report_api' v")).toBe(false);
    const response = await intake(owner);
    const survivor = await intake(other);
    expect(await intake(other, response, 'unsafe')).toBeNull();
    const report = await intake(owner, response, 'unsafe','consented fixture');
    expect(report.state).toBe('queued');
    await db.exec('reset role');
    await db.exec('set role maya_report_moderator');
    expect(await value('select excerpt v from maya_safety.queue')).toBe('consented fixture');
    await expect(db.exec('select * from maya_safety.responses')).rejects.toThrow();
    expect(await value('select maya_safety.mark_reviewed($1) v',[report.id])).toBe(true);
    expect(await value('select count(*)::int v from maya_safety.queue')).toBe(0);
    await db.exec('reset role');
    expect(await value('select excerpt v from maya_safety.responses where id=$1',[response])).toBeNull();
    await db.exec('set role maya_safety_owner');
    await expect(db.exec(rollback)).rejects.toThrow('PRESERVE_SAFETY_RECORDS');
    await db.exec('rollback; reset role');
    expect(await value('select maya_safety.close_subject($1) v',[owner])).toBeTruthy();
    expect(await value('select id v from maya_safety.responses')).toBe(survivor);
    expect(await value('select sum(amount)::int v from public."FoundationFixturePayment"')).toBe(1200);
  } finally {
    await db.close();
  }
}, 20000);
