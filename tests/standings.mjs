// node --test tests/standings.mjs
import assert from 'node:assert/strict'
import test from 'node:test'
import { rankPlayers, buildRankMap, rankChanges, loadPages } from '../src/field.js'

const player = (id, name, points, wins) => ({id, name, total_points:points, total_wins:wins})
const win = (player_id, n) => ({player_id, round_id:'r'+n, round:{round_number:n}})
const roster = [
  player('a','א',2,2), player('b','ב',4,2), player('c','ג',4,2),
  player('d','ד',4,3), player('e','ה',6,1),
]
const wins = [win('b',8), win('b',3), win('c',12), win('c',2), win('a',12),
  win('a',6),win('d',3),win('d',4),win('d',9),win('e',5)]

test('points, wins, recency, Hebrew name, stable id, with unique consecutive positions', () => {
  const ranked = rankPlayers(roster,wins)
  assert.deepEqual(buildRankMap(ranked), {e:1,d:2,c:3,b:4,a:5})
  assert.equal(roster[0].id,'a')
  const tied = [player('z','ת',0,0),player('y','א',0,0),player('x','א',0,0)]
  assert.deepEqual(buildRankMap(rankPlayers(tied,[])),{x:1,y:2,z:3})
  assert.deepEqual(buildRankMap(rankPlayers(tied.reverse(),[])),{x:1,y:2,z:3})
  assert.deepEqual(buildRankMap(rankPlayers([],[])),{})
})

test('a win in round 12 moves the player from 4 to 3 on equal points and wins', () => {
  const changes = rankChanges(rankPlayers(roster,wins), wins, 'r12', [
    {player_id:'c',won:true,points:2}, {player_id:'a',won:true,points:1},
  ])
  assert.deepEqual(changes.c,{from:4,to:3,label:'עלה ממקום 4 למקום 3'})
  assert.deepEqual(changes.b,{from:3,to:4,label:'ירד ממקום 3 למקום 4'})
  assert.deepEqual(Object.keys(changes).sort(),['b','c'])
})

test('exclude the latest win when breaking a tie in the previous table', () => {
  const players = [player('b','ב',4,2),player('c','ג',6,3)]
  const results = [...wins,win('c',6)]
  const changes = rankChanges(rankPlayers(players,results), results,'r12', [{player_id:'c',won:true,points:2}])
  assert.equal(changes.c.from,2)
  assert.equal(changes.c.to,1)
  assert.deepEqual(rankChanges(rankPlayers(players,results),results,'r13',[{player_id:'b',won:false,points:0}]),{})
})

test('pagination includes late results and never returns partial history after a read failure', async () => {
  const all = Array.from({length:1001}, (_,i)=>win('a',i+1))
  const read = async (a,b) => ({data:all.slice(a,b+1)})
  const paged = await loadPages(()=>({range:read}))
  assert.equal(paged.data.length,1001)
  const failed = await loadPages(()=>({range:(a,b)=>a===500 ? {error:'offline'} : read(a,b)}))
  assert.equal(failed.data,null)
  assert.equal(failed.error,'offline')
})
