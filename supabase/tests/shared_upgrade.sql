-- Exercise an upgrade with both flagged and unflagged changes and a legacy publication.
savepoint legacy_authoring;
update ams_private.protocol_versions v set reviewer_edited=true
from ams_private.protocols p where v.protocol_id=p.id and p.source_key='cmj_jump';
update ams_private.protocol_versions v set purpose='Original reviewer note'
from ams_private.protocols p where v.protocol_id=p.id and p.source_key='yo_yo_ir1';
update ams_private.protocol_versions v set status='published',published_at=now()
from ams_private.protocols p where v.protocol_id=p.id and p.source_key='sprint_30m_splits';
\ir ../migrations/20261213004800_shared_protocol_authoring.sql
do $$ begin
  assert (select count(*) from ams_private.protocol_versions where status='template')=1;
  assert exists(select from ams_private.protocol_versions where reviewer_edited and status='draft');
  assert exists(select from ams_private.protocol_versions where purpose='Original reviewer note' and status='draft');
  assert exists(select from ams_private.protocol_versions where status='published' and approval_date is null);
end $$;
rollback to legacy_authoring;
release savepoint legacy_authoring;
