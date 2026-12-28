import React, {useEffect, useRef, useState} from 'react'
import {supabase} from './supabase'
import {canDraw, drawOnce, isOrder, shuffleKits} from './drawOrder.js'
import {createDrawSound, readDrawMute} from './drawSound.js'

const revealTimes = [1350,2450,3350,4120]

function SoundButton({muted,onToggle}) {
  const label = muted ? 'הפעלת צלילי ההגרלה' : 'השתקת צלילי ההגרלה'
  return <button type="button" className="ko-sound" aria-label={label} title={label}
    data-muted={muted} onClick={onToggle}>
    <svg viewBox="0 0 24 24" width="23" height="23" fill="none" stroke="currentColor"
      strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 9h4l5-4v14l-5-4H3z"/>
      {muted ? <path d="m16 10 5 5m0-5-5 5"/> : <path d="M15.6 8.8a5 5 0 0 1 0 6.4M18.5 6a9 9 0 0 1 0 12"/>}
    </svg>
  </button>
}

const kits = {
  pink:['#ff80c0','#af2161','#571443'], blue:['#2876ff','#1137ab','#fff'],
  cyan:['#75ecff','#259bc8','#083458'], white:['#ffffff','#b9cddd','#102642'],
  green:['#32df83','#078045','#043825'], yellow:['#ffe358','#e99b0d','#4b3304'],
}
function Jersey({color}) {
  const [bright,shade,ink] = kits[color]
  return <svg className="ko-shirt" viewBox="0 0 128 122" aria-hidden="true">
    <path fill={shade} d="M44 8q20 10 40 0v20H44z"/>
    <path fill={bright} d="M45 7Q64 29 83 7l23 9q5 2 7 8l12 28-23 10-6-12 1 61q-33 6-66 0l1-61-6 12L3 52l12-28q2-6 7-8Z"/>
    <path fill={shade} opacity=".38" d="M22 16 45 7q19 24 38 0l23 9-10 8L64 40 32 24zM32 39l32 17 32-17v14L64 70 32 53zM32 66l32 17 32-17v14L64 97 32 80z"/>
    <path fill={shade} d="M32 50 26 62l-4-2q11-16 6-32l10 18-1 61 55 1-2-61 10-19q-5 16 6 32l-4 2-6-12 1 61q-33 6-66 0z" opacity=".59"/>
    <path stroke={ink} fill="none" strokeWidth="4" d="M43 8q21 27 42 0M6 47l23 10m70 0 23-10"/>
    <path stroke={ink} fill="none" strokeWidth="2.5" d="m24 19 15-6m50 0 15 6M43 37h9"/>
    <path fill={ink} d="m75 32 6-2 6 2v6q0 4-6 7-6-3-6-7z"/>
    <path fill="none" stroke={bright} strokeWidth="1.6" d="m78 35 3 5 3-5"/>
    <text x="64" y="72" textAnchor="middle" fill={ink} fontFamily="Arial,sans-serif" fontSize="17" letterSpacing="1" fontWeight="900">VRA</text>
  </svg>
}

function Pitch() {
  return <svg className="ko-pitch" viewBox="0 0 440 248" preserveAspectRatio="none" aria-hidden="true">
    <g fill="none" stroke="currentColor" strokeWidth="1.5">
      <rect x="13" y="13" width="414" height="222" rx="2"/>
      <path d="M220 13v222M13 58h56v132H13M427 58h-56v132h56M13 92h21v64H13M427 92h-21v64h21"/>
      <circle cx="220" cy="124" r="44"/><path d="M69 98q26 26 0 52M371 98q-26 26 0 52"/>
    </g>
  </svg>
}

function Reveal({teams, index, visible, waiting}) {
  const team = teams[index]
  const [bright] = kits[team.key]
  return <div className={'ko-slot '+(waiting?'ko-bench ':'ko-starter ')+(visible?'ko-landed':'ko-spin')}
    style={{'--kit':bright}} aria-hidden={!visible}>
    <div className="ko-window">
      {visible ? <Jersey color={team.key}/> :
        <div className="ko-reel" aria-hidden="true">
          {[...teams,...teams].map((_,i)=><Jersey key={i} color={teams[(index+i+1)%teams.length].key}/>)}
        </div>}
    </div>
    <b>{visible ? team.name : '•••'}</b>
  </div>
}

function DrawScreen({session, order, colors, onClose, replayOnly, sound, muted, onToggle}) {
  const ref = useRef(null)
  const teams = order.map(k=>colors.find(t=>t.key===k))
  const [run,setRun] = useState(replayOnly ? 0 : 1)
  const [revealed,setRevealed] = useState(replayOnly ? teams.length : 0)
  const done = revealed === teams.length
  useEffect(()=>{
    const el = ref.current
    el.showModal()
    return ()=>el.close()
  },[])
  useEffect(()=>{
    if (!run || done) return
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const timers = revealTimes.slice(0,order.length).map((delay,i)=>
      setTimeout(()=>setRevealed(i+1),reduce ? 0 : delay))
    return ()=>timers.forEach(clearTimeout)
  },[run,done,order.length])
  useEffect(()=>{
    if (!run) return
    const hide = ()=>{ if (document.hidden) sound.silence() }
    document.addEventListener('visibilitychange',hide)
    if (done) sound.play('crowd')
    else if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches)
      sound.play('roll',revealTimes[order.length-1]/1000)
    return ()=>{
      document.removeEventListener('visibilitychange',hide)
      sound.silence()
    }
  },[sound,run,done,order.length])
  return <dialog ref={ref} className="ko-dialog" onCancel={e=>{e.preventDefault();onClose()}}
    aria-labelledby="ko-title" dir="rtl">
    <div className="ko-stage" key={run}>
      <header><SoundButton muted={muted} onToggle={onToggle}/><strong>{session.demo ? "הדגמה" : "מחזור "+session.round_number} · {teams.length} קבוצות</strong>
        <button type="button" aria-label="סגירה" onClick={onClose}>×</button></header>
      <div className="ko-spot">
        <div className="ko-label">הגרלת סדר המשחקים</div>
        <h2 id="ko-title">{revealed<2?'מי עולה ראשון?':'משחק הפתיחה'}</h2>
      </div>
      <div className="ko-field">
        <Pitch/>
        <Reveal teams={teams} index={0} visible={revealed>0}/>
        <span className="ko-vs" dir="ltr">VS</span>
        <Reveal teams={teams} index={1} visible={revealed>1}/>
      </div>
      <div className="ko-wait">
        <h3>סדר הכניסה</h3>
        {teams.slice(2).map((team,i)=><div className="ko-entry" key={team.key}>
          <span className="ko-num">{i+3}</span>
          <Reveal teams={teams} index={i+2} visible={revealed>i+2} waiting/>
          <small>{i===0?'הבאה בתור':'אחרונה בתור'}</small>
        </div>)}
      </div>
      <p className="ko-rule">אחרי ניצחון, המנצחת נשארת והבאה בתור נכנסת.</p>
      <div className="ko-buttons">
        {done ? <>
          <button type="button" className="ko-primary" onClick={onClose}>סיום</button>
          <button type="button" onClick={()=>{sound.unlock();setRevealed(0);setRun(r=>r+1)}}>צפייה חוזרת</button>
        </> : <button type="button" onClick={()=>setRevealed(teams.length)}>דילוג לתוצאה</button>}
      </div>
      <span className="ko-sr" role="status">{done ? teams[0].name+' נגד '+teams[1].name+'. סדר הכניסה לפי התור הוא '+teams.slice(2).map(t=>t.name).join(', ') : 'ההגרלה בעיצומה'}</span>
      {done && run>0 && <div className="ko-burst" aria-hidden="true">{Array.from({length:28},(_,i)=>
        <i key={i} style={{left:(i*37%100)+'%',background:kits[teams[i%teams.length].key][0],
          animationDelay:(i%7)*.055+'s','--drift':((i%5-2)*31)+'px'}}/>)}</div>}
    </div>
  </dialog>
}

export default function OpeningDraw({session, colors, onSaved, archive=false}) {
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const [screen,setScreen] = useState(null)
  const lock = useRef(false)
  const [sound] = useState(createDrawSound)
  const [muted,setMuted] = useState(readDrawMute)
  const eligible = canDraw(session,colors)
  useEffect(()=>{
    if (eligible && !archive) sound.preload()
    return ()=>sound.close()
  },[sound,eligible,archive])
  function toggleSound() {
    sound.mute(!muted,Boolean(screen))
    setMuted(!muted)
  }
  function close() {
    sound.close()
    setScreen(null)
  }
  if (!eligible) return null
  const order = session.opening_order
  const ready = isOrder(order,session.selected_team_colors)
  if (archive && !ready) return null
  const names = keys=>keys.map(key=>colors.find(c=>c.key===key).name)
  async function open() {
    if (lock.current) return
    if (!ready) sound.unlock()
    if (session.demo) {setScreen({order:shuffleKits(session.selected_team_colors),replayOnly:false});return}
    if (ready) {setScreen({order,replayOnly:true});return}
    lock.current = true
    setBusy(true)
    setError('')
    try {
      const result = await drawOnce(supabase,session)
      onSaved(result)
      setScreen({order:result,replayOnly:false})
    } catch {
      sound.close()
      setError('לא ניתן לאשר את סדר המשחקים. בדקו את החיבור או רעננו את החלוקה ונסו שוב.')
    } finally {lock.current=false;setBusy(false)}
  }
  return <>
    <div className="ko-launch-row">
      <SoundButton muted={muted} onToggle={toggleSound}/>
      <button type="button" className="ko-launch" disabled={busy} onClick={open}>
        <span className="ko-mini" aria-hidden="true">{(ready?order:session.selected_team_colors).map(key=><Jersey color={key} key={key}/>)}</span>
        <span><strong>{busy?'מאשרים את ההגרלה…':ready?'סדר המשחקים':session.demo?'הגרלת פתיחה לדוגמה':'הגרלת פתיחה'}</strong>
          <small>{ready?names(order.slice(0,2)).join(' נגד ')+' · אחריהן '+names(order.slice(2)).join(' ואז '):session.demo?'כל לחיצה מגרילה סדר חדש':'מחזור '+session.round_number+' · מי עולה ראשון?'}</small>
        </span>
      </button>
      {error && <div className="notice error-box" role="alert">{error}</div>}
    </div>
    {screen && <DrawScreen session={session} colors={colors} {...screen} onClose={close}
      sound={sound} muted={muted} onToggle={toggleSound}/>}
  </>
}
