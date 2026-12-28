-- The existing admin DELETE policy and FK cascade remove one lineup and
-- its assignments together. A saved draw (zero points) is also a result.
set local lock_timeout = '3s';
create function public.vra_protect_played_lineup() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if old.round_number is null then
    raise exception 'Missing round number' using errcode='VR001';
  end if;
  -- Same key as vra_save_round / vra_save_teams. DELETE already holds
  -- the row lock, so fail on contention instead of reversing lock order.
  if not pg_try_advisory_xact_lock(87422,old.round_number) then
    raise exception 'Round is being updated' using errcode='VR002';
  end if;
  if exists(select 1 from public.rounds where round_number=old.round_number) then
    raise exception 'Round already recorded' using errcode='VR003';
  end if;
  return old;
end $$;

create trigger vra_protect_played_lineup before delete on public.training_sessions
for each row execute function public.vra_protect_played_lineup();
notify pgrst, 'reload schema';
