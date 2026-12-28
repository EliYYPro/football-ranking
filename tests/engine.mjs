// Run the real allocator over synthetic rosters and team counts, offline.
import {build} from 'esbuild'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const src = readFileSync('src/TeamBuilder.jsx','utf8')+'\nexport {generateBalancedTeams,buildRecentTeammateHistory}'
const bundle=await build({stdin:{contents:src,resolveDir:process.cwd()+'/src',loader:'jsx'},write:false,platform:'node',bundle:true,format:'cjs',plugins:[{name:'isolate',setup(b){
 b.onResolve({filter:/^\.\/supabase$/},()=>({path:'stub',namespace:'mock'}))
 b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:'export const supabase={}' }))
}}]})
const local={exports:{}}
new Function('module','exports',bundle.outputFiles[0].text)(local,local.exports)
const b=local.exports
assert.deepEqual(b.defaultKits(3),['pink','blue','white'])
assert.deepEqual(b.defaultKits(4),['pink','blue','white','yellow'])
const seeds=Array.from({length:30},(_,i)=>{
 const rating={...b.emptyRating,passing:1+i%10,technical:1+(i%7),speed:3+i%5,goalkeeper:2+i%6,preferred_position:['general','defense','attack'][i%3]}
 return {id:String(i+1),rating,overall:b.overallRating(rating)}
})
const history=b.buildRecentTeammateHistory([],[])
let passed=0
for(const n of [18,19,20,21,22,23,24,27])for(let k=2;k<=6;k++)for(const mode of ['balanced','skill','variety']){
 for(const kind of ['normal','together','apart']){
 const pair=kind==='normal'?null:['1','2']
 const r=b.generateBalancedTeams(seeds.slice(0,n),history,b.TEAM_COLORS.slice(0,k),mode,{},pair,kind==='apart')
 const ids=r.teams.flat().map(x=>x.id),caps=r.teams.map(z=>z.length)
 assert.equal(ids.length,n)
 assert.equal(new Set(ids).size,n)
 assert.ok(Math.max(...caps)-Math.min(...caps)<=1)
 if(pair)assert.equal(r.teams.some(team=>pair.every(id=>team.some(p=>p.id===id))),kind==='together')
 passed++
 }
}
const lock=(count,total)=>b.generateBalancedTeams(seeds.slice(0,total),history,b.TEAM_COLORS.slice(0,4),'balanced',{pink:seeds.slice(0,count)})
assert.throws(()=>lock(6,20),/נעולה/)
assert.deepEqual(lock(5,21).teams[0],seeds.slice(0,5))
console.log('PASS',passed,'allocation cases and 2 lock checks')
