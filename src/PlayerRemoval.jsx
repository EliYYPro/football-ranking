import React, {useEffect, useRef, useState} from 'react'
import {supabase} from './supabase'
import {guestLevel, isGuestPlayer} from './guestPlayers'

function displayName(player) {
  return isGuestPlayer(player) ? ('שחקן מזדמן ברמה ' + guestLevel(player)) : player.name
}

// The same write changes both the roster and leaderboard. Check the version
// shown in the confirmation and require exactly one row back, even under RLS.
async function changeRoster(player) {
  const restore = Boolean(player.deleted_at)
  const payload = restore
    ? {deleted_at:null, active_before_delete:null, is_active:player.active_before_delete}
    : {deleted_at:new Date().toISOString(), active_before_delete:player.is_active, is_active:false}
  let request = supabase.from('players').update(payload)
    .eq('id',player.id).eq('name',player.name).eq('is_active',player.is_active)
  request = restore ? request.eq('deleted_at',player.deleted_at) : request.is('deleted_at',null)
  const {data,error} = await request.select('*').single()
  if (error || data?.id !== player.id || Boolean(data.deleted_at) === restore) {
    throw new Error('Roster change not confirmed')
  }
  return data
}

export function RemovalDialog({player, onClose, onChange}) {
  const ref = useRef(null)
  const pending = useRef(false)
  const [saving,setSaving] = useState(false)
  const [error,setError] = useState('')
  const restore = Boolean(player.deleted_at)
  useEffect(()=>{
    const dialog = ref.current
    dialog.showModal()
    return () => dialog.close()
  },[])
  async function submit() {
    if (pending.current) return
    pending.current = true
    setSaving(true)
    setError('')
    try {
      const updated = await changeRoster(player)
      onChange(updated)
    } catch {
      setError('לא התקבל אישור לשינוי. יש לרענן את העמוד ולבדוק את מצב השחקן.')
      pending.current = false
      setSaving(false)
    }
  }
  return <dialog ref={ref} className="vra-removal" aria-labelledby="removal-title" aria-describedby="removal-info"
    onCancel={event=>{event.preventDefault(); if (!pending.current) onClose()}}>
    <h2 id="removal-title">{restore ? 'לשחזר' : 'למחוק'} את <bdi>{displayName(player)}</bdi>?</h2>
    <p id="removal-info">{restore
      ? isGuestPlayer(player) ? 'השחקן יחזור לחלוקות כמזדמן.' : player.active_before_delete
        ? 'השחקן יחזור לסגל הפעיל עם הנתונים הקודמים שלו.'
        : 'השחקן יחזור לרשימת השחקנים במצב מוסתר.'
      : 'השחקן יוסר מרשימת השחקנים, מהטבלה ומחלוקות חדשות. התוצאות והחלוקות הקודמות יישמרו. אפשר לשחזר אותו דרך ״שחקנים שנמחקו״.'}</p>
    {error && <p role="alert">{error}</p>}
    <div>
      <button type="button" disabled={saving} onClick={onClose}>{error ? 'סגור' : 'ביטול'}</button>
      {!error && <button type="button" className={restore?'vra-recover':'vra-confirm-remove'} disabled={saving} onClick={submit}>
        {saving ? 'שומר…' : restore ? 'שחזור שחקן' : 'מחיקת שחקן'}
      </button>}
    </div>
  </dialog>
}

export function PlayerBin({players, disabled, onSelect}) {
  if (!players.length) return null
  return <details className="vra-bin">
    <summary>שחקנים שנמחקו ({players.length})</summary>
    {players.map(p=><div key={p.id}>
      <span><bdi>{displayName(p)}</bdi><small>נמחק ב־{new Date(p.deleted_at).toLocaleDateString('he-IL',{timeZone:'Asia/Jerusalem'})}</small></span>
      <button type="button" className="vra-recover" aria-label={'שחזור '+displayName(p)} disabled={disabled} onClick={()=>onSelect(p)}>שחזר</button>
    </div>)}
  </details>
}
