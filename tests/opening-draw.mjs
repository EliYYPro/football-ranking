import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {PGlite} from '@electric-sql/pglite'
import {canDraw, drawOnce, isOrder, shuffleKits} from '../src/drawOrder.js'

const keys = ['pink','blue','green','white']
const colors = keys.map(key=>({key}))
const session = {id:'s', status:'confirmed', revision:1, team_count:4, selected_team_colors:keys}
test('only saved sets of 3 or 4 distinct known colors',()=>{
  assert(canDraw(session,colors))
  for (const invalid of [{status:'draft'}, {team_count:5},{selected_team_colors:['pink','pink','green','white']},{selected_team_colors:['pink','blue','green','other']}]) {
    assert(!canDraw({...session,...invalid},colors))
  }
  assert(!canDraw(null,colors))
})
test('all 6 or 24 possible orders are equally represented in the shuffle choices',()=>{
  for (const n of [3,4]) {
    const input = Object.freeze(keys.slice(0,n)), unique = new Set()
    function visit(size, prefix) {
      if (size===1) {
        const order=shuffleKits(input,()=>prefix.shift())
        assert(isOrder(order,input))
        unique.add(order.join())
        return
      }
      for (let i=0;i<size;i++) visit(size-1,[...prefix,i])
    }
    visit(n,[])
    assert.equal(unique.size,n===3 ? 6 : 24)
  }
  const bytes = [255,1,0]
  shuffleKits(keys.slice(0,3),()=>bytes.shift())
  assert.equal(bytes.length,0)
})
test('concurrent opens return the winning write, a stale revision fails and replay is read-only',async()=>{
  const order = [...keys].reverse()
  const responses = [null,{opening_order:order},null,null]
  const request={eq(){return this},select(){return this},is(){return this},update(){return this},async maybeSingle(){return {data:responses.shift()}}}
  const db={from:()=>request}
  assert.deepEqual(await drawOnce(db,session),order)
  await assert.rejects(()=>drawOnce(db,session))
  assert.deepEqual(await drawOnce(null,{...session,opening_order:order}),order)
})
test('a draw persists on lineup edits, resets on color changes and respects existing admin access',async()=>{
  const db = new PGlite()
  await db.exec(`create role authenticated;
    create table training_sessions(id integer primary key, status text, team_count int, selected_team_colors text[], revision int);
    insert into training_sessions values (1,'confirmed',4,'{pink,blue,green,white}',1);
    grant select,update on training_sessions to authenticated;
    alter table training_sessions enable row level security;
    create policy admins on training_sessions for all to authenticated using(current_setting('vra.admin')='yes') with check(current_setting('vra.admin')='yes');`)
  const sql=readFileSync(new URL('../db/opening-draw.sql',import.meta.url),'utf8')
  await db.exec('begin;'+sql+'commit;')
  await db.exec("set role authenticated;set vra.admin='no'")
  const update=()=>db.query("update training_sessions set opening_order='{green,blue,white,pink}' where id=1 and revision=1 and opening_order is null returning *")
  assert.equal((await update()).rows.length,0)
  await db.exec("set vra.admin='yes'")
  assert.equal((await update()).rows[0].revision,1)
  assert.equal((await update()).rows.length,0)
  await assert.rejects(db.exec("update training_sessions set opening_order='{pink,pink,green,white}'"))
  await db.exec("update training_sessions set revision=2,selected_team_colors='{pink,green,blue,white}'")
  const order=async()=>(await db.query('select opening_order from training_sessions')).rows[0].opening_order
  assert.deepEqual(await order(),['green','blue','white','pink'])
  await db.exec("update training_sessions set revision=3,selected_team_colors='{yellow,blue,green,white}'")
  assert.equal(await order(),null)
  await db.exec("update training_sessions set opening_order='{green,blue,white,yellow}'; update training_sessions set revision=4,team_count=3,selected_team_colors='{blue,white,pink}'")
  assert.equal(await order(),null)
  await db.exec("update training_sessions set opening_order='{white,blue,pink}'")
  assert.deepEqual(await order(),['white','blue','pink'])
  await db.close()
})
