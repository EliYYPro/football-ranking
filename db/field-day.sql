-- Additive migration. Install before switching to the field-day client.
-- Keep existing data, RLS and policies. Both functions run with the caller's rights.
begin;
set local lock_timeout = '3s';
alter table public.training_sessions add column if not exists revision integer not null default 1;
alter table public.rounds add column if not exists revision integer not null default 1;

create or replace function public.vra_save_teams(fixture jsonb, entries jsonb, editing uuid, expected integer)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  f public.training_sessions%rowtype;
  old_row public.training_sessions%rowtype;
  saved public.training_sessions%rowtype;
  n integer;
  colors text[];
begin
  if public.is_admin() is not true then raise exception 'Admin required' using errcode='42501'; end if;
  f := jsonb_populate_record(null::public.training_sessions,fixture);
  n := jsonb_array_length(entries);
  select array_agg(value) into colors from jsonb_array_elements_text(fixture->'selected_team_colors');
  if (f.round_number>0 and f.session_date is not null and n=f.selected_count and f.team_count between 2 and 6
    and f.preferred_team_size in (4,5,6) and f.team_count=cardinality(colors) and jsonb_typeof(entries)='array'
    and f.team_count=(select count(distinct c) from unnest(colors) c)
    and colors <@ array['pink','blue','cyan','white','yellow','green']::text[]) is not true
    then raise exception 'Invalid team settings'; end if;
  perform pg_advisory_xact_lock(87422,f.round_number);
  select * into old_row from public.training_sessions where round_number=f.round_number for update;
  if old_row.id is distinct from editing or coalesce(old_row.revision,0) is distinct from expected
    then raise exception 'החלוקה השתנתה. פתח אותה מחדש מההיסטוריה.'; end if;
  if (select count(distinct e.player_id)<>n or count(distinct e.team_color)<>f.team_count
       or count(distinct (e.team_color,e.team_position))<>n
       from jsonb_to_recordset(entries) e(player_id uuid,team_color text,team_position int)
       join public.players p on p.id=e.player_id and (p.is_active or p.is_guest)
       where e.team_color=any(colors) and e.team_position between 1 and n)
    then raise exception 'Invalid roster'; end if;
  if editing is null then
    insert into public.training_sessions(round_number,session_date,preferred_team_size,team_count,
      selected_team_colors,selected_count,balance_score,status)
    values (f.round_number,f.session_date,f.preferred_team_size,f.team_count,
      f.selected_team_colors,n,f.balance_score,'confirmed') returning * into saved;
  else
    update public.training_sessions set session_date=f.session_date,preferred_team_size=f.preferred_team_size,
      team_count=f.team_count,selected_team_colors=f.selected_team_colors,selected_count=n,
      balance_score=f.balance_score,status='confirmed',revision=revision+1
      where id=editing and revision=expected returning * into strict saved;
    delete from public.training_assignments where session_id=saved.id;
  end if;
  insert into public.training_assignments(session_id,player_id,team_color,team_position)
    select saved.id,e.player_id,e.team_color,e.team_position
    from jsonb_to_recordset(entries) e(player_id uuid,team_color text,team_position int);
  if (select count(*) from public.training_assignments where session_id=saved.id)<>n
    then raise exception 'Assignment count mismatch'; end if;
  return jsonb_build_object('id',saved.id,'revision',saved.revision,'count',n);
end $$;

create or replace function public.vra_save_round(fixture jsonb, entries jsonb, editing uuid,
  expected integer, allocation_id uuid, allocation_revision integer)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  f public.rounds%rowtype;
  old_row public.rounds%rowtype;
  saved public.rounds%rowtype;
  alloc public.training_sessions%rowtype;
  n integer;
  winners integer;
  points_count integer;
  valid_count integer;
  draw boolean;
begin
  if public.is_admin() is not true then raise exception 'Admin required' using errcode='42501'; end if;
  f := jsonb_populate_record(null::public.rounds,fixture);
  n := jsonb_array_length(entries);
  if (f.round_number>0 and f.round_date is not null and n>0 and f.winner_photo_position between 0 and 100) is not true
    then raise exception 'Invalid round settings'; end if;
  perform pg_advisory_xact_lock(87422,f.round_number);
  select * into alloc from public.training_sessions where round_number=f.round_number and status='confirmed' for update;
  if alloc.id is distinct from allocation_id or coalesce(alloc.revision,0) is distinct from allocation_revision
    then raise exception 'החלוקה השתנתה. טען מחדש ובדוק את המנצחים.'; end if;
  select * into old_row from public.rounds where round_number=f.round_number for update;
  if old_row.id is distinct from editing or coalesce(old_row.revision,0) is distinct from expected
    then raise exception 'התוצאה השתנתה. פתח אותה מחדש מההיסטוריה.'; end if;
  draw := coalesce(f.winner_caption='תיקו בין הקבוצות ללא אלופי מחזור',false);
  select count(distinct e.player_id),count(*) filter(where e.won),count(distinct e.points) filter(where e.won)
    into valid_count,winners,points_count
    from jsonb_to_recordset(entries) e(player_id uuid,points int,won boolean,red_card boolean)
    join public.players p on p.id=e.player_id and p.is_active and not p.is_guest
    where ((e.won and e.points between 1 and 3) or (not e.won and e.points=0))
      and e.red_card is not null and (alloc.id is null or exists(
        select 1 from public.training_assignments a where a.session_id=alloc.id and a.player_id=e.player_id));
  if valid_count<>n or draw<>(winners=0) or points_count>1 then raise exception 'Invalid round results'; end if;
  if editing is null then
    insert into public.rounds(round_number,round_date,winner_caption,winner_photo_url,winner_photo_position)
    values(f.round_number,f.round_date,f.winner_caption,f.winner_photo_url,f.winner_photo_position)
    returning * into saved;
  else
    update public.rounds set round_date=f.round_date,winner_caption=f.winner_caption,
      winner_photo_url=f.winner_photo_url,winner_photo_position=f.winner_photo_position,revision=revision+1
      where id=editing and revision=expected returning * into strict saved;
    -- Preserve history of players since hidden from active roster, and unrelated columns.
    delete from public.results r using public.players p
      where r.round_id=saved.id and p.id=r.player_id and p.is_active and not p.is_guest
      and not exists(select 1 from jsonb_to_recordset(entries) e(player_id uuid) where e.player_id=r.player_id);
  end if;
  insert into public.results(round_id,player_id,points,won,red_card)
    select saved.id,e.player_id,e.points,e.won,e.red_card
    from jsonb_to_recordset(entries) e(player_id uuid,points int,won boolean,red_card boolean)
    on conflict(round_id,player_id) do update set points=excluded.points,won=excluded.won,red_card=excluded.red_card;
  if (select count(*) from public.results r join public.players p on r.player_id=p.id
      where r.round_id=saved.id and p.is_active and not p.is_guest)<>n then raise exception 'Result count mismatch'; end if;
  return jsonb_build_object('id',saved.id,'revision',saved.revision,'count',n);
end $$;
revoke all on function public.vra_save_teams(jsonb,jsonb,uuid,integer) from public,anon;
revoke all on function public.vra_save_round(jsonb,jsonb,uuid,integer,uuid,integer) from public,anon;
grant execute on function public.vra_save_teams(jsonb,jsonb,uuid,integer) to authenticated;
grant execute on function public.vra_save_round(jsonb,jsonb,uuid,integer,uuid,integer) to authenticated;
notify pgrst, 'reload schema';
commit;
