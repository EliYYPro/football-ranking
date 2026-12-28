import test from 'node:test'
import assert from 'node:assert/strict'
import {setImmediate as flush} from 'node:timers/promises'
import {createDrawSound,readDrawMute} from '../src/drawSound.js'

test('draw audio skips stale cues, stays muted and stops on close',async()=>{
  const starts=[], pending=[]
  let stopped=0, stored
  globalThis.document={hidden:false}
  globalThis.localStorage={getItem:()=>stored,setItem:(_,value)=>{stored=value}}
  globalThis.fetch=async()=>({ok:true,arrayBuffer:async()=>new ArrayBuffer(2)})
  globalThis.window={AudioContext:class {
    state='running'
    decodeAudioData(){return new Promise(resolve=>pending.push(resolve))}
    createBufferSource(){return {
      playbackRate:{},connect(){},disconnect(){},stop(){stopped++},
      start(){starts.push([this.buffer.name,this.playbackRate.value])}
    }}
    async close(){}
  }}
  const sound=createDrawSound()
  sound.unlock()
  sound.play('roll',4)
  await flush()
  sound.play('crowd')
  await flush()
  pending.shift()({name:'roll',duration:3.5})
  pending.shift()({name:'crowd',duration:2.6})
  await flush()
  assert.deepEqual(starts,[['crowd',1]])
  sound.mute(true,true)
  assert.equal(stopped,1)
  assert.equal(readDrawMute(),true)
  sound.play('roll',4)
  assert.equal(starts.length,1)
  sound.mute(false,true)
  assert.equal(readDrawMute(),false)
  assert.deepEqual(starts[1],['roll',3.5/4])
  sound.close()
  assert.equal(stopped,2)
  sound.unlock()
  sound.play('roll',4)
  await flush()
  sound.close()
  pending.shift()({name:'roll',duration:3.5})
  await flush()
  assert.equal(starts.length,2)
})
