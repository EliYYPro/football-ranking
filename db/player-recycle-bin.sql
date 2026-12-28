-- Existing players remain unchanged. A NULL timestamp means the player is on the
-- roster, including players temporarily hidden with is_active = false.
set local lock_timeout = '3s';
alter table public.players
  add column deleted_at timestamptz,
  add column active_before_delete boolean,
  add constraint players_recycle_state check (
    (deleted_at is null and active_before_delete is null) or
    (deleted_at is not null and active_before_delete is not null and is_active is false)
  );
notify pgrst, 'reload schema';
