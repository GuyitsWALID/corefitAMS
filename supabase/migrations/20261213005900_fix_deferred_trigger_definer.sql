-- Fix deferred constraint triggers firing at commit time under authenticated caller role.
-- Deferred triggers run after SECURITY DEFINER RPCs return, so the trigger functions themselves
-- must be SECURITY DEFINER with an empty search_path to read ams_private.enrolment_branches / enrolments.
alter function ams_private.check_enrolment_primary_branch() security definer set search_path = '';
alter function ams_private.check_enrolment_on_status() security definer set search_path = '';
