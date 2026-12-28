// Standalone PostgreSQL WASM. No external URL, credentials, or data.
import { PGlite } from '@electric-sql/pglite'
import assert from 'node:assert/strict'
import fs from 'node:fs'
const db = new PGlite()
const sql = fs.readFileSync(new URL('../db/field-day.sql',import.meta.url),'utf8')
const one = async (q,...params)=>(await db.query(q,params)).rows[0]
const id = i=>'00000000-0000-4000-8000-'+String(i).padStart(12,'0')
await db.exec(`
create role authenticated;
create role anon;
create function public.is_admin() returns boolean language sql as $$select current_setting('vra.test',true)='yes'$$;
create schema auth;
create function auth.uid() returns uuid language sql as $$select '00000000-0000-4000-8000-000000000099'::uuid$$;
grant usage on schema auth to authenticated;
create table players(id uuid primary key,is_active boolean default true,is_guest boolean default false);
create table rounds(id uuid primary key default gen_random_uuid(),round_number int unique,round_date date,winner_caption text,winner_photo_url text,winner_photo_position smallint not null default 16 check(winner_photo_position between 0 and 100));
create table results(id uuid primary key default gen_random_uuid(),round_id uuid references rounds,player_id uuid references players,points int check(points between 0 and 3),won boolean,red_card boolean,opponent_team text,unique(round_id,player_id));
create table training_sessions(id uuid primary key default gen_random_uuid(),round_number int,session_date date not null,preferred_team_size smallint not null check(preferred_team_size in (4,5,6)),team_count smallint not null check(team_count between 2 and 6),selected_team_colors text[] not null,selected_count int not null check(selected_count>0),balance_score numeric,status text not null check(status='confirmed'),created_by uuid default auth.uid(),check(cardinality(selected_team_colors)=team_count));
create unique index session_number on training_sessions(round_number) where round_number is not null;
create table training_assignments(session_id uuid references training_sessions on delete cascade,player_id uuid references players,team_color text,team_position int,primary key(session_id,player_id));
grant select,insert,update,delete on all tables in schema public to authenticated;
`)
await db.exec(fs.readFileSync(new URL('../database-upgrade-guest-players.sql',import.meta.url),'utf8'))
for(const table of ['players','results','rounds','training_sessions','training_assignments']) {
 await db.exec(`alter table ${table} enable row level security;
 create policy write_admin on ${table} for all to authenticated using(public.is_admin()) with check(public.is_admin());`)
 if (['players','results','rounds'].includes(table)) await db.exec(`create policy read_all on ${table} for select to anon,authenticated using(true)`)
}
await db.exec(sql)
await db.exec(sql)
for (const file of ['opening-draw','protect-played-lineups']) {
  const migration=fs.readFileSync(new URL(`../db/${file}.sql`,import.meta.url),'utf8')
  await db.exec('begin;'+migration+'commit;')
}
assert.equal((await one("select bool_and(not has_function_privilege('anon',oid,'execute') and has_function_privilege('authenticated',oid,'execute') and not prosecdef) as ok from pg_proc where proname in ('vra_save_teams','vra_save_round')")).ok,true)
for(let i=1;i<=6;i++) await one('insert into players(id,is_guest,guest_level) values($1,$2,case when $2 then 5 end) returning id',id(i),i===6)
const session={round_number:12,session_date:'2026-12-09',preferred_team_size:5,team_count:2,selected_team_colors:['pink','blue'],selected_count:4,balance_score:92}
const lineup=[1,2,3,4].map(i=>({player_id:id(i),team_color:i<=2?'pink':'blue',team_position:i%2+1}))
const result=lineup.map((p,i)=>({player_id:p.player_id,won:i<2,points:i<2?2:0,red_card:i===3}))
const round={round_number:12,round_date:'2026-12-09',winner_photo_position:16}
const teams=async (head=session,rows=lineup,old=null,expected=0)=>(await one('select vra_save_teams($1,$2,$3,$4) as r',JSON.stringify(head),JSON.stringify(rows),old,expected)).r
let a
const save=async (head=round,rows=result,old=null,expected=0,alloc=a)=>(await one('select vra_save_round($1,$2,$3,$4,$5,$6) as r',JSON.stringify(head),JSON.stringify(rows),old,expected,alloc?.id??null,alloc?.revision??0)).r
const snapshot=async()=>JSON.stringify(await Promise.all(['rounds','results','training_sessions','training_assignments'].map(t=>db.query('select * from '+t+' order by 1,2').then(r=>r.rows))))
let passed=0
async function denied(label,fn,pattern){
 const before=await snapshot()
 await assert.rejects(fn,pattern)
 assert.equal(before,await snapshot())
 console.log('OK unchanged',label)
 passed++
}
await db.exec("set role authenticated")
await denied('non-admin session',()=>teams(),/Admin required/)
await denied('non-admin results',()=>save(),/Admin required/)
await db.exec("set vra.test='yes'")
a=await teams()
assert.equal(a.count,4)
await denied('duplicate session',()=>teams(),/החלוקה/)
await denied('duplicate assignment',()=>teams({...session,round_number:13},[...lineup.slice(0,3),lineup[1]]),/Invalid roster/)
await db.exec("reset role; alter table training_assignments add constraint test_fail check(team_position<3);set role authenticated")
await denied('rollback after deleting prior assignments',()=>teams({...session,balance_score:75},lineup.map((r,i)=>i===1?{...r,team_position:3}:r),a.id,1),/test_fail/)
const prev=a
a=await teams(session,lineup,a.id,1)
assert.equal(a.revision,2)
await denied('stale team edit',()=>teams(session,lineup,a.id,1),/החלוקה/)
await denied('result after roster changed',()=>save(round,result,null,0,prev),/החלוקה/)
await denied('guest in results',()=>save(round,result.map((r,i)=>i===0?{...r,player_id:id(6)}:r)),/Invalid round results/)
await denied('winner outside lineup',()=>save(round,result.map((r,i)=>i===0?{...r,player_id:id(5)}:r)),/Invalid round results/)
await db.exec("reset role; alter table results add constraint test_fail2 check(points<3); set role authenticated")
const fails=result.map(r=>({...r,points:r.won?3:0}))
await denied('rollback after inserting new round',()=>save(round,fails),/test_fail2/)
let r=await save()
assert.equal(r.count,4)
await denied('delete played lineup',()=>db.query('delete from training_sessions where id=$1',[a.id]),/Round already recorded/)
await denied('duplicate result',()=>save(),/התוצאה/)
await denied('failed edit preserves old result',()=>save({...round,winner_photo_position:80},fails.slice(0,3),r.id,1),/test_fail2/)
const draw={...round,winner_caption:'תיקו בין הקבוצות ללא אלופי מחזור'}
await denied('draw with winner',()=>save(draw,result,r.id,1),/Invalid round results/)
const updated=await save(draw,result.map(e=>({...e,points:0,won:false})),r.id,1)
assert.equal(updated.revision,2)
assert.equal((await one('select sum(points)::int as p from results')).p,0)
await denied('stale result edit',()=>save(round,result,r.id,1),/התוצאה/)
assert.equal((await save({...round,round_number:13},result,null,0,null)).count,4)
await denied('delete tied lineup',()=>db.query('delete from training_sessions where id=$1',[a.id]),/Round already recorded/)
const beforePractice=await snapshot()
const temp={...session,round_number:14,team_count:3,selected_team_colors:['pink','blue','white']}
const assigned=lineup.map((p,i)=>i===3?{...p,team_color:'white'}:p)
const trial=await teams(temp,assigned)
const remove=(target,version,order)=>one('delete from training_sessions where id=$1 and round_number=14 and revision=$2 and opening_order is not distinct from $3::text[] returning id',target,version,order)
const order='{blue,pink,white}'
await db.query('update training_sessions set opening_order=$1 where id=$2',[order,trial.id])
await db.exec("set vra.test='no'")
assert.equal(await remove(trial.id,1,order),undefined)
await db.exec("set vra.test='yes'")
assert.equal(await remove(trial.id,2,order),undefined)
assert.equal(await remove(trial.id,1,null),undefined)
assert.equal((await remove(trial.id,1,order)).id,trial.id)
assert.equal(await snapshot(),beforePractice)
await denied('result after deletion',()=>save({...round,round_number:14},result,null,0,trial),/החלוקה/)
const replacement=await teams(temp,assigned)
assert.equal(await remove(trial.id,1,null),undefined)
assert.equal((await remove(replacement.id,1,null)).id,replacement.id)
assert.equal(await snapshot(),beforePractice)
console.log('PASS',passed,'unchanged failure paths, saves, revisions, draw, manual result and reapplying SQL')
await db.exec("reset role")
const backup=await db.dumpDataDir()
const restored=await PGlite.create({loadDataDir:backup})
for (const table of ['rounds','results','training_sessions','training_assignments','players']){
 const q='select * from '+table+' order by 1,2'
 assert.deepEqual((await restored.query(q)).rows,(await db.query(q)).rows)
}
console.log('PASS isolated round-trip of synthetic data with RLS')
await restored.close()
await db.close()
