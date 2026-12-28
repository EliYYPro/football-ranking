// Run with node tests/player-recycle-bin.mjs and @electric-sql/pglite, offline.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { PGlite } from '@electric-sql/pglite'

const db = new PGlite()
const sql = fs.readFileSync(new URL('../db/player-recycle-bin.sql', import.meta.url),'utf8')
const query = async text => (await db.query(text)).rows
await db.exec(`
  create role authenticated;
  create table players(id int primary key, is_active boolean not null, is_guest boolean not null);
  insert into players values(1,true,false),(2,false,false),(3,false,true);
  create table results(player_id int references players on delete cascade, points int);
  create table training_assignments(player_id int references players on delete cascade);
  create table player_ratings(player_id int references players on delete cascade, rating int);
  insert into results values(1,3),(2,1);
  insert into training_assignments values(1),(2),(3);
  insert into player_ratings values(1,8);
  create view leaderboard as select id from players where is_active and not is_guest;
  alter table players enable row level security;
  create policy everyone on players for select using (true);
  create policy admins on players for update to authenticated using (current_setting('test.admin')='yes') with check (current_setting('test.admin')='yes');
  grant select,update on players to authenticated;
`)
const history = () => query(`select (select json_agg(r) from results r) as results,
 (select json_agg(a) from training_assignments a) as assignments,
 (select json_agg(p) from player_ratings p) as ratings`)
const original = await history()
await db.exec('begin;'+sql+'commit;')
assert.deepEqual(await query('select id from leaderboard'),[{id:1}])
const start = await query('select * from players order by id')
const remove = `update players set deleted_at=now(),active_before_delete=is_active,is_active=false where deleted_at is null returning id`
await db.exec("set role authenticated; set test.admin='no'")
assert.equal((await query(remove)).length,0)
await db.exec("set test.admin='yes'")
assert.equal((await query(remove)).length,3)
assert.equal((await query(remove)).length,0)
await assert.rejects(query("update players set is_active=true where id=1"),/players_recycle_state/)
await db.exec('reset role')
assert.deepEqual(await query('select id from leaderboard'),[])
assert.deepEqual(await history(),original)
await db.exec('set role authenticated; update players set is_active=active_before_delete, active_before_delete=null,deleted_at=null where deleted_at is not null; reset role')
assert.deepEqual(await query('select * from players order by id'),start)
assert.deepEqual(await history(),original)
console.log('PASS permissions, reversible deletion, hidden and guest status, stale writes, historical data')
await db.close()
