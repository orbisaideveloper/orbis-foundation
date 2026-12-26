begin;
lock table maya_safety.responses,maya_safety.closed in access exclusive mode;
do $$begin
 if exists(select from maya_safety.responses) or exists(select from maya_safety.closed)
 then raise exception 'PRESERVE_SAFETY_RECORDS'; end if;
end$$;
drop function maya_safety.close_subject(text);
drop function maya_safety.expire();
drop function maya_safety.mark_reviewed(uuid);
drop function maya_safety.intake(text,text,uuid,text,text);
drop view maya_safety.queue;
drop table maya_safety.responses,maya_safety.closed;
drop function maya_safety.valid_subject(text);
drop schema maya_safety;
commit;
