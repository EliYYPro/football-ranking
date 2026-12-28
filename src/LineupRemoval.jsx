import React, {useEffect, useRef, useState} from 'react'
import {supabase} from './supabase'

export default function LineupRemoval({session, onClose, onRemoved}) {
  const ref = useRef(null)
  const pending = useRef(false)
  const [final, setFinal] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const number = session.round_number
  useEffect(()=>{
    const dialog = ref.current
    dialog.showModal()
    return ()=>dialog.close()
  },[])
  async function remove() {
    if (!final || pending.current) return
    pending.current = true
    setBusy(true)
    try {
      // Match exactly what was reviewed, including whether a draw has since been made.
      let request = supabase.from('training_sessions').delete().eq('id',session.id)
        .eq('round_number',number).eq('revision',session.revision).eq('status','confirmed')
      request = session.opening_order
        ? request.eq('opening_order','{'+session.opening_order.join(',')+'}')
        : request.is('opening_order',null)
      const {data,error} = await request.select('id').single()
      if (error || data?.id !== session.id) throw error || new Error()
      onRemoved(session)
    } catch (err) {
      setError(err?.code==='VR003' ? 'כבר נשמרה תוצאה למחזור. החלוקה מוגנת ממחיקה.'
        : err?.code==='VR002' ? 'המחזור מתעדכן כעת. רענן את ההיסטוריה ונסה שוב.'
        : 'המחיקה לא אושרה. ייתכן שהחלוקה השתנתה. רענן את ההיסטוריה ובדוק שוב.')
      pending.current = false
      setBusy(false)
    }
  }
  return <dialog ref={ref} className="vra-removal lineup-removal" dir="rtl"
    aria-labelledby="lineup-title" aria-describedby="lineup-details"
    onCancel={e=>{e.preventDefault(); if (!pending.current) onClose()}}>
    <h2 id="lineup-title">{final ? 'למחוק סופית' : 'למחוק'} את חלוקת מחזור {number}?</h2>
    <p id="lineup-details">{final
      ? 'החלוקה תוסר מההיסטוריה ולא ניתן יהיה לשחזר אותה דרך האתר. השחקנים עצמם יישארו בסגל.'
      : <>{new Intl.DateTimeFormat('he-IL').format(new Date(session.session_date+'T12:00:00'))} · {session.selected_count} שחקנים · {session.team_count} קבוצות<br/>המחיקה תסיר את השיבוצים{session.opening_order ? ' ואת הגרלת הפתיחה' : ''} של המחזור הזה בלבד.</>}</p>
    {error && <p role="alert">{error}</p>}
    <div>
      <button type="button" disabled={busy} onClick={onClose}>{error?'סגור':'ביטול'}</button>
      {!error && (final
        ? <button type="button" className="vra-confirm-remove" disabled={busy} onClick={remove}>{busy?'מוחק…':'מחיקה סופית'}</button>
        : <button type="button" className="lineup-continue" onClick={()=>{setFinal(true);ref.current.querySelector('button').focus()}}>המשך לאישור</button>)}
    </div>
  </dialog>
}
