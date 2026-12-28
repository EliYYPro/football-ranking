-- Draws are optional and independent of team revisions and league results.
set local lock_timeout = '3s';
alter table public.training_sessions
  add column opening_order text[],
  add constraint valid_opening_order check (
    opening_order is null or (
      status = 'confirmed' and team_count in (3,4)
      and cardinality(opening_order) = team_count
      and opening_order @> selected_team_colors
      and opening_order <@ selected_team_colors
    ) is true
  );

-- Keep a draw when editing players. Changing the shirt set starts a new draw.
create function public.vra_clear_changed_draw() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if old.opening_order is not null and (
    new.team_count is distinct from old.team_count or
    not (old.selected_team_colors @> new.selected_team_colors and
         old.selected_team_colors <@ new.selected_team_colors)
  ) then
    new.opening_order := null;
  end if;
  return new;
end $$;
create trigger vra_clear_changed_draw before update of team_count, selected_team_colors
on public.training_sessions for each row execute function public.vra_clear_changed_draw();
notify pgrst, 'reload schema';
