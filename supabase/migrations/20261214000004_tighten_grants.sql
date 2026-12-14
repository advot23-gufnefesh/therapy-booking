-- Security review: remove table privileges the app never uses.
-- TRUNCATE/TRIGGER/REFERENCES are not limited by row-level security, and admins must never be writable by clients.
revoke truncate, trigger, references on all tables in schema public from authenticated, anon;
revoke insert, update, delete on public.admins from authenticated;
alter default privileges in schema public revoke truncate, trigger, references on tables from authenticated, anon;
