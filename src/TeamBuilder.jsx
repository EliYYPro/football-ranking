import { avatarFallback, today, loadPages } from './field'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from './supabase'
import LineupRemoval from './LineupRemoval'
import OpeningDraw from './OpeningDraw'
import { isGuestPlayer, guestLevel, guestSkillProfile, guestDisplayName, guestBadge } from './guestPlayers'
import { readDraft as readSavedDraft, saveDraft, clearDraft, hasMeaningfulTeamDraft, formatDraftTime } from './adminDrafts'

export function CoachAvatar() { return <span className="coach-avatar" role="img" aria-label="מאמן — משרוקית"><svg viewBox="0 0 32 32" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M12 13H4a2 2 0 0 0-2 2v5h9"/><path d="M12 10h7l3 4a9 9 0 1 1-10-1z"/><circle cx="21" cy="21" r="3"/><circle cx="15" cy="9" r="2"/></svg></span> }

export function GuestAvatar() {
  return <span className="guest-avatar" role="img" aria-label="שחקן מזדמן — כדורגל עם סימן פלוס">
    <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="14" cy="17" r="10.5"/>
      <path d="M14 11.3l4.5 3.2-1.7 5.2h-5.6l-1.7-5.2zM14 11.3V6.5M9.5 14.5l-4.6-1.1M11.2 19.7l-3.1 3.5M16.8 19.7l3.2 3.5M18.5 14.5l4.6-1.1"/>
      <circle cx="24.5" cy="7.5" r="6" fill="#11334a" strokeWidth="1.5"/>
      <path d="M24.5 4.7v5.6M21.7 7.5h5.6" strokeWidth="2"/>
    </svg>
  </span>
}

export const TEAM_COLORS = [
  { key: 'pink', name: 'ורוד' },
  { key: 'blue', name: 'כחול' },
  { key: 'cyan', name: 'תכלת' },
  { key: 'white', name: 'לבן' },
  { key: 'yellow', name: 'צהוב' },
  { key: 'green', name: 'ירוק' },
]

export function defaultKits(count) {
  return ['pink','blue','white','yellow','cyan','green'].slice(0,count)
}

export const RATING_FIELDS = [
  { key: 'technical', label: 'יכולת טכנית' },
  { key: 'passing', label: 'דיוק' },
  { key: 'speed', label: 'מהירות' },
  { key: 'attack', label: 'התקפה' },
  { key: 'defense', label: 'הגנה' },
  { key: 'physical', label: 'פיזיות' },
  { key: 'game_iq', label: 'חוכמת משחק' },
  { key: 'goalkeeper', label: 'יכולת בשער' },
]

export const POSITION_OPTIONS = [
  ['general', 'כללי'],
  ['goalkeeper', 'שוער'],
  ['defense', 'הגנה'],
  ['midfield', 'קישור'],
  ['attack', 'התקפה'],
]

export const emptyRating = {
  technical: 5,
  passing: 5,
  speed: 5,
  attack: 5,
  defense: 5,
  physical: 5,
  game_iq: 5,
  goalkeeper: 5,
  preferred_position: 'general',
}

export function fullName(player) {
  return player?.name || [player?.first_name, player?.last_name].filter(Boolean).join(' ') || 'שחקן'
}

export function ratingComplete(rating) {
  if (!rating) return false
  return RATING_FIELDS.every(({ key }) => Number(rating[key]) >= 1 && Number(rating[key]) <= 10)
}

export function overallRating(rating) {
  if (!ratingComplete(rating)) return null
  const score =
    Number(rating.technical) * 0.18 +
    Number(rating.passing) * 0.14 +
    Number(rating.speed) * 0.10 +
    Number(rating.attack) * 0.15 +
    Number(rating.defense) * 0.15 +
    Number(rating.physical) * 0.10 +
    Number(rating.game_iq) * 0.18
  return Math.round(score * 10) / 10
}

export function ratingLevelClass(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return 'rating-missing'
  if (n >= 7.5) return 'rating-elite'
  if (n >= 6.5) return 'rating-strong'
  if (n >= 5.5) return 'rating-medium'
  return 'rating-low'
}

function clampRating(value) {
  const n = Number(value)
  if (!Number.isFinite(n)) return 1
  return Math.max(1, Math.min(10, Math.round(n)))
}

function ratingForGeneration(rating) {
  const source = { ...emptyRating, ...(rating || {}) }
  const normalized = { ...source }
  RATING_FIELDS.forEach(({ key }) => {
    const n = Number(source[key])
    normalized[key] = Number.isFinite(n) && n >= 1 && n <= 10 ? n : 5
  })
  normalized.preferred_position = POSITION_OPTIONS.some(([value]) => value === source.preferred_position)
    ? source.preferred_position
    : 'general'
  return normalized
}

function average(list) {
  if (!list.length) return 0
  return list.reduce((sum, n) => sum + Number(n || 0), 0) / list.length
}

function variance(list) {
  if (list.length < 2) return 0
  const avg = average(list)
  return average(list.map(n => (n - avg) ** 2))
}

function shuffled(list) {
  const next = [...list]
  for (let i = next.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[next[i], next[j]] = [next[j], next[i]]
  }
  return next
}

function pairKey(a, b) {
  return [a, b].sort().join('|')
}

function tripleKey(a, b, c) {
  return [a, b, c].sort().join('|')
}

// Rotate pairings AND three-player cores across the last three approved rounds.
// Recent rounds matter most; guests are placeholders and do not build history.
function buildRecentTeammateHistory(sessions, assignments, guestIds = new Set()) {
  const pairs = new Map()
  const triples = new Map()
  const recentSessions = [...sessions]
    .sort((a, b) => Number(b.round_number || 0) - Number(a.round_number || 0) ||
      String(b.session_date || '').localeCompare(String(a.session_date || '')))
    .slice(0, 3)
  const weights = new Map(recentSessions.map((session, index) => [session.id, 3 - index]))
  const grouped = new Map()

  assignments.filter(row => weights.has(row.session_id) && !guestIds.has(row.player_id)).forEach(row => {
    const key = `${row.session_id}:${row.team_color}`
    if (!grouped.has(key)) grouped.set(key, new Set())
    grouped.get(key).add(row.player_id)
  })

  grouped.forEach((players, teamKey) => {
    const ids = [...players]
    const weight = weights.get(teamKey.split(':')[0]) || 1
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const pair = pairKey(ids[i], ids[j])
        pairs.set(pair, (pairs.get(pair) || 0) + weight)
        for (let k = j + 1; k < ids.length; k++) {
          const triple = tripleKey(ids[i], ids[j], ids[k])
          triples.set(triple, (triples.get(triple) || 0) + weight)
        }
      }
    }
  })

  return { pairs, triples }
}

function reunionPenalty(team, history) {
  let pairs = 0
  let triples = 0
  for (let i = 0; i < team.length; i++) {
    for (let j = i + 1; j < team.length; j++) {
      pairs += history.pairs.get(pairKey(team[i].id, team[j].id)) || 0
      for (let k = j + 1; k < team.length; k++) {
        triples += history.triples.get(tripleKey(team[i].id, team[j].id, team[k].id)) || 0
      }
    }
  }
  // A repeated trio is recognized as a core, not counted as a hard prohibition.
  // The scale stays below team-strength variance to preserve balance.
  return { pairs, triples, total: pairs + triples * 0.35 }
}

function teamMetrics(team) {
  const ratings = team.map(p => p.rating)
  const overalls = team.map(p => p.overall)
  return {
    size: team.length,
    overall: average(overalls),
    attack: average(ratings.map(r => Number(r.attack))),
    defense: average(ratings.map(r => Number(r.defense))),
    speed: average(ratings.map(r => Number(r.speed))),
    goalkeeper: average(ratings.map(r => Number(r.goalkeeper))),
  }
}

function evaluateTeams(teams, history, mode = 'balanced') {
  const metrics = teams.map(teamMetrics)
  const avgSize = average(metrics.map(m => m.size))

  // A team with one extra player has a numerical advantage. We therefore
  // intentionally prefer a slightly lower average ability for that team.
  const adjustedOverall = metrics.map(m => m.overall + (m.size - avgSize) * 0.72)

  let repeatPenalty = 0
  let repeatedPairs = 0
  teams.forEach(team => {
    const recent = reunionPenalty(team, history)
    repeatPenalty += recent.total
    for (let i = 0; i < team.length; i++) {
      for (let j = i + 1; j < team.length; j++) {
        if (history.pairs.has(pairKey(team[i].id, team[j].id))) repeatedPairs++
      }
    }
  })

  let positionPenalty = 0
  teams.forEach(team => {
    const positions = team.map(p => p.rating.preferred_position)
    if (!positions.includes('defense') && !positions.includes('general')) positionPenalty += 1.5
    if (!positions.includes('attack') && !positions.includes('general')) positionPenalty += 1.5
  })

  const objective =
    variance(adjustedOverall) * 13 +
    variance(metrics.map(m => m.attack)) * 3.2 +
    variance(metrics.map(m => m.defense)) * 3.4 +
    variance(metrics.map(m => m.speed)) * 1.4 +
    variance(metrics.map(m => m.goalkeeper)) * 2.3 +
    positionPenalty * 1.6 +
    repeatPenalty * (mode === 'variety' ? 2.0 : mode === 'skill' ? 0.08 : 0.55)

  const range = values => Math.max(...values) - Math.min(...values)
  const qualityPenalty =
    range(adjustedOverall) * 6.4 +
    range(metrics.map(m => m.attack)) * 1.4 +
    range(metrics.map(m => m.defense)) * 1.6 +
    range(metrics.map(m => m.goalkeeper)) * 0.7 +
    repeatedPairs * 0.25

  const balanceScore = Math.max(55, Math.min(99, Math.round((100 - qualityPenalty) * 10) / 10))
  return { objective, balanceScore, metrics }
}

function capacitiesFor(count, teamCount) {
  const safeTeamCount = Math.max(2, Math.min(6, Number(teamCount) || 4))
  const base = Math.floor(count / safeTeamCount)
  const remainder = count % safeTeamCount
  return Array.from({ length: safeTeamCount }, (_, i) => base + (i < remainder ? 1 : 0))
}


function pairIsTogether(teams, pairIds) {
  if (!pairIds) return true
  return teams.some(team => pairIds.every(id => team.some(p => p.id === id)))
}

function generateBalancedTeams(selectedPlayers, history, activeTeams, mode = 'balanced', lockedTeams = {}, requiredPairIds = null, apart = false) {
  if (!Array.isArray(selectedPlayers) || !selectedPlayers.length) return null
  if (!Array.isArray(activeTeams) || activeTeams.length < 2) return null

  const capacities = capacitiesFor(selectedPlayers.length, activeTeams.length)
  const averageCapacity = average(capacities)
  const leagueAverage = average(selectedPlayers.map(p => Number(p.overall || 5)))

  // Build a reliable first draft instead of relying only on thousands of random shuffles.
  // Players are handled from strongest to weakest. Teams with an extra slot are given a
  // slightly lower target average so the numerical advantage is compensated by ability.
  const teams = activeTeams.map(t => [...(lockedTeams[t.key] || [])])
  const lockedIds = new Set(Object.values(lockedTeams).flat().map(p => p.id))
  const fixed = Object.keys(lockedTeams)
  // Locks freeze complete rosters. Redistribute the extra slots before evaluating.
  if (fixed.length) {
    const sizes = [...capacities]
    for (const [i,team] of activeTeams.entries()) {
      if (!fixed.includes(team.key)) continue
      const pos = sizes.indexOf(teams[i].length)
      if (pos < 0) throw new Error('גודל הקבוצה הנעולה אינו מתאים למספר השחקנים. פתח נעילה או בחר מחליף.')
      capacities[i] = sizes.splice(pos,1)[0]
    }
    activeTeams.forEach((t,i)=>{if (!fixed.includes(t.key)) capacities[i] = sizes.shift()})
  }
  const constrainedPair = !apart && requiredPairIds?.length === 2 && requiredPairIds.every(id => selectedPlayers.some(p => p.id === id))
    ? requiredPairIds : null
  const pairMembers = constrainedPair ? constrainedPair.map(id => selectedPlayers.find(p => p.id === id)) : []
  if (constrainedPair) {
    const existingGroups = teams.map((team, index) => ({
      index, count: team.filter(p => constrainedPair.includes(p.id)).length
    }))
    const separate = existingGroups.filter(group => group.count > 0)
    if (separate.length > 1) {
      throw new Error('שני השחקנים נמצאים בקבוצות נעולות שונות. יש לפתוח את הנעילה וליצור חלוקה מחדש.')
    }
    const initialIndex = separate.length ? separate[0].index : -1
    if (initialIndex >= 0) {
      const missingMembers = pairMembers.filter(p => !teams[initialIndex].some(member => member.id === p.id))
      if (teams[initialIndex].length + missingMembers.length > capacities[initialIndex]) {
        throw new Error('אין מספיק מקום בקבוצה הנעולה כדי לשבץ יחד את שני השחקנים. יש לפתוח את הנעילה.')
      }
      teams[initialIndex].push(...missingMembers)
    } else {
      // Seed the two players as one inseparable unit before the normal balancing pass.
      // Choose the best available destination without altering any pre-locked team.
      const candidateIndices = teams.map((team, index) => index).filter(index =>
        !Object.prototype.hasOwnProperty.call(lockedTeams, activeTeams[index].key) &&
        teams[index].length + 2 <= capacities[index]
      )
      if (!candidateIndices.length) {
        throw new Error('אין קבוצה פנויה לשיבוץ המשותף של שני השחקנים. פתח נעילת קבוצה או שנה את הכמות.')
      }
      const best = candidateIndices.map(index => {
        const combined = [...teams[index], ...pairMembers]
        const target = leagueAverage - (capacities[index] - averageCapacity) * 0.72
        return {
          index,
          score: Math.abs(average(combined.map(p => Number(p.overall || 5))) - target) * 2.2 +
            reunionPenalty(combined, history).total * (mode === 'variety' ? 2 : mode === 'skill' ? .08 : .55)
        }
      }).sort((a,b) => a.score - b.score)[0]
      teams[best.index].push(...pairMembers)
    }
  }
  const seededTeams = teams.map(team => [...team])
  const seededIds = new Set([...lockedIds, ...(constrainedPair || [])])
  const ordered = selectedPlayers.filter(p => !seededIds.has(p.id)).sort((a, b) => Number(b.overall || 5) - Number(a.overall || 5))

  ordered.forEach(player => {
    let bestIndex = -1
    let bestScore = Infinity

    teams.forEach((team, index) => {
      if (team.length >= capacities[index]) return

      const next = [...team, player]
      const targetAverage = leagueAverage - (capacities[index] - averageCapacity) * 0.72
      const projectedAverage = average(next.map(p => Number(p.overall || 5)))
      const repeats = reunionPenalty(next, history).total - reunionPenalty(team, history).total
      const positions = next.map(p => p.rating?.preferred_position || 'general')
      const duplicatePositionPenalty = positions.filter(pos => pos === player.rating?.preferred_position && pos !== 'general').length > 1 ? 0.08 : 0
      const goalkeeperBoost = player.rating?.preferred_position === 'goalkeeper' && team.some(p => p.rating?.preferred_position === 'goalkeeper') ? 0.35 : 0

      const score =
        Math.abs(projectedAverage - targetAverage) * 2.2 +
        repeats * (mode === 'variety' ? 2.0 : mode === 'skill' ? 0.08 : 0.55) +
        duplicatePositionPenalty +
        goalkeeperBoost +
        team.length * 0.015

      if (score < bestScore) {
        bestScore = score
        bestIndex = index
      }
    })

    // Defensive fallback: there should always be a team with capacity, but if state/data
    // is unusual, place the player in the first available team instead of failing silently.
    if (bestIndex < 0) bestIndex = teams.findIndex((team, index) => team.length < capacities[index])
    if (bestIndex >= 0) teams[bestIndex].push(player)
  })

  if (teams.some((team, index) => team.length !== capacities[index])) {
    // Guaranteed fallback partition. This keeps the button functional even if a future
    // data edge case makes the greedy pass incomplete.
    const fallbackTeams = seededTeams.map(team => [...team])
    const pool = [...ordered]
    capacities.forEach((capacity, teamIndex) => {
      fallbackTeams[teamIndex].push(...pool.splice(0, Math.max(0, capacity - fallbackTeams[teamIndex].length)))
    })
    const fallbackEvaluation = evaluateTeams(fallbackTeams, history, mode)
    return { teams: fallbackTeams, evaluation: fallbackEvaluation }
  }

  let bestTeams = teams.map(team => [...team])
  let bestEvaluation = evaluateTeams(bestTeams, history, mode)

  // Lightweight local optimization: swap players between teams when the score improves.
  // Much faster and more stable on phones than rebuilding 7,000 complete random drafts.
  for (let attempt = 0; attempt < 650; attempt += 1) {
    const a = Math.floor(Math.random() * bestTeams.length)
    let b = Math.floor(Math.random() * bestTeams.length)
    if (a === b) b = (b + 1) % bestTeams.length
    if (!bestTeams[a].length || !bestTeams[b].length || Object.keys(lockedTeams).includes(activeTeams[a].key) || Object.keys(lockedTeams).includes(activeTeams[b].key)) continue

    const ai = Math.floor(Math.random() * bestTeams[a].length)
    const bi = Math.floor(Math.random() * bestTeams[b].length)
    // Hard constraint for this single fixture: neither member may be swapped out.
    if (constrainedPair && (constrainedPair.includes(bestTeams[a][ai].id) || constrainedPair.includes(bestTeams[b][bi].id))) continue
    const candidate = bestTeams.map(team => [...team])
    ;[candidate[a][ai], candidate[b][bi]] = [candidate[b][bi], candidate[a][ai]]

    const evaluation = evaluateTeams(candidate, history, mode)
    if (evaluation.objective < bestEvaluation.objective) {
      bestTeams = candidate
      bestEvaluation = evaluation
    }
  }

  if (constrainedPair && !pairIsTogether(bestTeams, constrainedPair)) throw new Error('שגיאה באילוץ הזוג למחזור הזה.')
  if (apart && requiredPairIds && pairIsTogether(bestTeams, requiredPairIds)) {
    const source = bestTeams.findIndex(team=>team.some(p=>p.id===requiredPairIds[0]))
    if (fixed.includes(activeTeams[source].key)) throw new Error('שני השחקנים באותה קבוצה נעולה. פתח נעילה כדי להפריד.')
    let best = null
    for (const [i, team] of bestTeams.entries()) {
      if (i===source || fixed.includes(activeTeams[i].key)) continue
      for (const id of requiredPairIds) for (const [j, other] of team.entries()) {
        const candidate = bestTeams.map(t=>[...t])
        const k = candidate[source].findIndex(p=>p.id===id)
        candidate[i][j] = candidate[source][k]
        candidate[source][k] = other
        const evaluation = evaluateTeams(candidate,history,mode)
        if (!best || best.evaluation.objective>evaluation.objective) best={teams:candidate,evaluation}
      }
    }
    if (!best) throw new Error('צריך לפתוח נעילה בקבוצה נוספת כדי להפריד את הצמד.')
    return best
  }
  return { teams: bestTeams, evaluation: bestEvaluation }
}


export function RatingEditor({ player, initialRating, onClose, onSaved = () => {}, readOnly = false }) {
  const [form, setForm] = useState({ ...emptyRating, ...(initialRating || {}) })
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState('')
  const overall = overallRating(form)

  useEffect(() => {
    setForm({ ...emptyRating, ...(initialRating || {}) })
  }, [player?.id, initialRating])

  function setRatingValue(key, value) {
    setForm(prev => ({ ...prev, [key]: clampRating(value) }))
  }

  async function save() {
    setSaving(true)
    setMessage('')
    const payload = {
      player_id: player.id,
      ...Object.fromEntries(RATING_FIELDS.map(({ key }) => [key, Number(form[key])])),
      preferred_position: form.preferred_position,
      updated_at: new Date().toISOString(),
    }
    const { error } = await supabase.from('player_ratings').upsert(payload, { onConflict: 'player_id' })
    setSaving(false)
    if (error) setMessage(`שגיאה: ${error.message}`)
    else {
      onSaved(payload)
      onClose()
    }
  }

  return (
    <div className="rating-overlay" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="rating-panel card">
        <div className="rating-panel-head">
          <div>
            <span className="eyebrow">{readOnly ? 'ADMIN • צפייה בלבד' : 'מידע פרטי למאמן'}</span>
            <h2>נתונים</h2>
          </div>
          <button type="button" className="tb-icon-button" onClick={onClose}>✕</button>
        </div>

        <div className="rating-player-head">
          {isCoach(player) ? <CoachAvatar /> : isGuestPlayer(player) ? <GuestAvatar /> : <img src={player.photo_url || avatarFallback(fullName(player))} alt="" />}
          <div><b>{fullName(player)}</b><small>רמה כללית מחושבת: {overall ?? '—'}</small></div>
        </div>

        <label className="tb-position-field">
          <span>עמדה מועדפת</span>
          <select disabled={readOnly} value={form.preferred_position} onChange={e => setForm({ ...form, preferred_position: e.target.value })}>
            {POSITION_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>

        <div className="rating-sliders">
          {RATING_FIELDS.map(({ key, label }) => (
            <label className="rating-line" key={key}>
              <span>{label}</span>
              <input
                type="range"
                min="1"
                max="10"
                step="1"
                disabled={readOnly}
                value={form[key]}
                onChange={e => setRatingValue(key, e.target.value)}
              />
              <input
                className="rating-number-input"
                type="number"
                min="1"
                max="10"
                step="1"
                disabled={readOnly}
                value={form[key]}
                onChange={e => setRatingValue(key, e.target.value)}
              />
            </label>
          ))}
        </div>

        {message && <div className="tb-message error-box">{message}</div>}
        <div className="rating-actions">
          {readOnly ? (
            <button type="button" className="primary compact" onClick={onClose}>סגור</button>
          ) : (
            <>
              <button type="button" className="secondary" onClick={onClose}>ביטול</button>
              <button type="button" className="primary compact" disabled={saving} onClick={save}>{saving ? 'שומר…' : 'שמירת נתונים'}</button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

export function TeamHistoryPanel({ players = [], rounds = [], ready = false, onEdit = null }) {
  const [removal,setRemoval] = useState(null)
  const [notice,setNotice] = useState('')
  function removed(session) {
    setSessions(list=>list.filter(row=>row.id!==session.id))
    setAssignments(list=>list.filter(row=>row.session_id!==session.id))
    setExpandedId(null)
    setRemoval(null)
    setNotice(`חלוקת מחזור ${session.round_number} נמחקה.${session.opening_order?' גם סדר המשחקים הוסר.':''}`)
    requestAnimationFrame(()=>document.querySelector('.lineup-notice')?.scrollIntoView({block:'center'}))
  }
  const [sessions, setSessions] = useState([])
  const [assignments, setAssignments] = useState([])
  const [expandedId, setExpandedId] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    async function load() {
      setLoading(true)
      const { data: sessionRows, error: sessionError } = await supabase
        .from('training_sessions')
        .select('*')
        .order('round_number', { ascending: false, nullsFirst: false })
        .order('session_date', { ascending: false })
      if (sessionError) {
        setError(sessionError.message)
        setLoading(false)
        return
      }
      const rows = sessionRows || []
      let assignmentRows = []
      if (rows.length) {
        const { data, error: assignmentError } = await loadPages(()=>supabase.from('training_assignments').select('*').in('session_id', rows.map(s => s.id)).order('session_id').order('player_id'))
        if (assignmentError) setError(assignmentError.message)
        else assignmentRows = data || []
      }
      setSessions(rows)
      setAssignments(assignmentRows)
      setLoading(false)
    }
    load()
  }, [])

  if (loading) return <div className="empty card">טוען היסטוריית חלוקות…</div>
  if (error) return <div className="notice error-box">שגיאה: {error}</div>

  return (
    <div className="tb-admin-history-list">
      {notice && <div role="status" className="status lineup-notice">{notice}</div>}
      {!sessions.length && <div className="empty card">אין חלוקות שמורות.</div>}
      {removal && <LineupRemoval session={removal} onClose={()=>setRemoval(null)} onRemoved={removed}/>}
      {sessions.map(session => {
        const rows = assignments.filter(a => a.session_id === session.id)
        const played = rounds.some(r=>Number(r.round_number)===Number(session.round_number))
        return (
          <article className="card tb-admin-history-card" key={session.id}>
            <button type="button" className="tb-admin-history-summary" onClick={() => setExpandedId(expandedId === session.id ? null : session.id)}>
              <span><b>מחזור {session.round_number || '—'}</b><small>{new Intl.DateTimeFormat('he-IL').format(new Date(`${session.session_date}T12:00:00`))}</small></span>
              <span>{session.selected_count} שחקנים</span>
              <span>יעד {session.preferred_team_size} לקבוצה</span>
              <span>{session.balance_score ? `${session.balance_score}% איזון` : '—'}</span>
              <span>{expandedId === session.id ? '▲' : '▼'}</span>
            </button>
            {expandedId === session.id && (
              <>
                <OpeningDraw session={session} colors={TEAM_COLORS} archive/>
                {onEdit && <div className="tb-admin-history-edit"><button type="button" className="secondary" onClick={() => onEdit(session.id)}>✎ ערוך חלוקת כוחות – מחזור {session.round_number}</button></div>}
                <div className="tb-archive-team-grid">
                {TEAM_COLORS.filter(team => rows.some(r => r.team_color === team.key)).map(team => (
                  <div className={`tb-archive-team team-${team.key}`} key={team.key}>
                    <b>{team.name}</b>
                    {rows.filter(r => r.team_color === team.key).sort((a, b) => (a.team_position || 0) - (b.team_position || 0)).map(row => {
                      const player = players.find(p => p.id === row.player_id)
                      return <span key={row.player_id}>{player ? isGuestPlayer(player) ? `שחקן מזדמן · רמה ${guestLevel(player)}` : fullName(player) : 'שחקן'}</span>
                    })}
                  </div>
                ))}
                </div>
                {ready && session.status==='confirmed' && session.round_number>0 && (played
                  ? <p className="lineup-locked">נשמרה תוצאה למחזור הזה, לכן החלוקה מוגנת ממחיקה.</p>
                  : <button className="lineup-delete" type="button" onClick={()=>setRemoval(session)}>מחיקת חלוקת מחזור {session.round_number}</button>)}
              </>
            )}
          </article>
        )
      })}
    </div>
  )
}

const isCoach = (p) => String(p?.name || '').trim().replace(/\s+/g, ' ') === 'דניאל לשר'
export const hasTeamDraft = () => hasMeaningfulTeamDraft(readSavedDraft('football-team-draft', {}))
const readDraft = () => readSavedDraft('football-team-draft', {})
const demoPlayers = Array.from({length:20},(_,i)=>({
  id:'demo-'+i, name:'שחקן '+String(i+1).padStart(2,'0'), is_active:true,
}))
const demoRatings = Object.fromEntries(demoPlayers.map((p,i)=>[p.id,{
  ...emptyRating,technical:3+(i*3)%7,passing:4+(i*5)%6,defense:3+i%7,
  speed:4+i%6,attack:3+(i*4)%7,goalkeeper:4+i%5,
}]))

export default function TeamBuilder({ players = [], rounds = [], editSessionId = null, onDraftRisk = () => {}, onResult = null, exitDemo = null }) {
  const demo = Boolean(exitDemo)
  const [demoOpen,setDemoOpen] = useState(false)
  const [preview,setPreview] = useState(null)
  function switchDemo(active) {
    setDemoOpen(active)
    window.scrollTo(0,0)
  }
  const handledDirectEdit = useRef(null)
  const pitch = useRef(null)
  const vacantTeamRef = useRef(null)
  const [initialDraft] = useState(() => demo ? {selectedIds:demoPlayers.map(p=>p.id)} : readDraft())
  const activePlayers = useMemo(() => players.filter(p => !p.deleted_at && (p.is_active || isGuestPlayer(p))).sort((a,b) => {
    const tier = p => isGuestPlayer(p) ? 2 : isCoach(p) ? 1 : 0
    return tier(a) - tier(b) ||
      (isGuestPlayer(a) && isGuestPlayer(b) ? guestLevel(a) - guestLevel(b) : 0) ||
      String(a.name).localeCompare(String(b.name),'he')
  }), [players])
  const [ratings, setRatings] = useState(demo ? demoRatings : {})
  const [sessions, setSessions] = useState([])
  const [assignments, setAssignments] = useState([])
  const [selectedIds, setSelectedIds] = useState(initialDraft.selectedIds || [])
  const [teamCount, setTeamCount] = useState(initialDraft.teamCount || 4)
  const [selectedColorKeys, setSelectedColorKeys] = useState(initialDraft.selectedColorKeys || defaultKits(teamCount))
  const [preferredSize, setPreferredSize] = useState(initialDraft.preferredSize || 5)
  const [sessionDate, setSessionDate] = useState(initialDraft.sessionDate || today())
  const [roundNumber, setRoundNumber] = useState(initialDraft.roundNumber || 1)
  const [search, setSearch] = useState('')
  const [attendanceFilter, setAttendanceFilter] = useState('all')
  const [generationMode, setGenerationMode] = useState(initialDraft.generationMode || 'balanced')
  const [draftFailed, setDraftFailed] = useState(false)
  useEffect(()=>{
    function warn(e) {e.preventDefault();e.returnValue=true}
    if (draftFailed) window.addEventListener('beforeunload',warn)
    return ()=>window.removeEventListener('beforeunload',warn)
  },[draftFailed])
  const [pair, setPair] = useState(initialDraft.pair || {})
  const [editRevision, setEditRevision] = useState(initialDraft.editRevision || 0)
  const [hydrated, setHydrated] = useState(false)
  const [lockedColorKeys, setLockedColorKeys] = useState(initialDraft.lockedColorKeys || [])
  const [undoStack, setUndoStack] = useState([])
  const [showConfirmation, setShowConfirmation] = useState(false)
  const [draftTeams, setDraftTeams] = useState(null)
  const [balanceScore, setBalanceScore] = useState(initialDraft.balanceScore ?? null)
  const [viewRatingPlayer, setViewRatingPlayer] = useState(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [generating, setGenerating] = useState(false)
  const [message, setMessage] = useState('')
  const [savedNumber, setSavedNumber] = useState(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [editingSessionId, setEditingSessionId] = useState(initialDraft.editingSessionId || null)
  const lastSaved = sessions.find(s=>s.status==='confirmed' && s.round_number)
  const drawSession = savedNumber == null ? lastSaved : sessions.find(s=>s.round_number===savedNumber)
  const showDraw = !loading && !editingSessionId && !selectedIds.length && !draftTeams &&
    drawSession && !rounds.some(r=>Number(r.round_number)===Number(drawSession.round_number))
  useEffect(()=>{
    if (loading || loadFailed || hydrated || !players.length) return
    if (initialDraft.editingSessionId && !initialDraft.editRevision) {
      setMessage('טיוטה ישנה נשמרה במכשיר. יש לפתוח מחדש את החלוקה מההיסטוריה כדי לערוך את הגרסה המעודכנת.')
    }
    const removed = new Set(players.filter(p=>p.deleted_at).map(p=>p.id))
    if (initialDraft.selectedIds?.some(id=>removed.has(id))) {
      setSelectedIds(ids=>ids.filter(id=>!removed.has(id)))
      setBalanceScore(null)
      setMessage('שחקנים שנמחקו הוסרו מהטיוטה. יש לבדוק את החלוקה לפני השמירה.')
    }
    if (removed.has(initialDraft.pair?.a) || removed.has(initialDraft.pair?.b)) forgetPair()
    if (initialDraft.draftTeams) {
      const restored = Object.fromEntries(Object.entries(initialDraft.draftTeams).map(([key,list])=>[key,list.map(item=>{
        const player = activePlayers.find(p=>p.id===(item.id||item))
        if (!player) return null
        const rating = guestSkillProfile(player) || ratingForGeneration(ratings[player.id])
        return {...player, rating, overall:overallRating(rating) ?? 5}
      }).filter(Boolean)]))
      setDraftTeams(restored)
    }
    setHydrated(true)
  },[loading,loadFailed,hydrated,players,activePlayers,initialDraft,ratings])
  useEffect(() => {
    if (demo || !hydrated || loading || loadFailed) return
    const compact = draftTeams && Object.fromEntries(Object.entries(draftTeams).map(([key,list])=>[key,list.map(p=>p.id)]))
    const ok = hasMeaningfulTeamDraft({selectedIds,draftTeams,editingSessionId}) ?
      saveDraft('football-team-draft', { selectedIds, teamCount, selectedColorKeys, preferredSize, sessionDate, roundNumber, draftTeams:compact, balanceScore, editingSessionId, generationMode, lockedColorKeys, pair, editRevision }) :
      clearDraft('football-team-draft')
    setDraftFailed(!ok && Boolean(selectedIds.length))
    onDraftRisk(!ok && Boolean(selectedIds.length))
  }, [hydrated, loading, selectedIds, teamCount, selectedColorKeys, preferredSize, sessionDate, roundNumber, draftTeams, balanceScore, editingSessionId, generationMode, lockedColorKeys, pair, editRevision])
  useEffect(()=>{setShowConfirmation(false)},[draftTeams, selectedIds, pair, teamCount, roundNumber, sessionDate])
  function forgetPair() {setPair({});vacantTeamRef.current=null}
  function exitAllocation() {
    if (demo) return exitDemo()
    if (!window.confirm('לצאת מחלוקת הכוחות ולמחוק את כל הבחירות והשינויים שלא נשמרו? חלוקות שכבר אושרו יישארו ללא שינוי.')) return
    forgetPair()
    setSelectedIds([])
    setTeamCount(4)
    setSelectedColorKeys(defaultKits(4))
    setPreferredSize(5)
    setSessionDate(today())
    setRoundNumber(nextRoundNumber)
    setSearch('')
    setAttendanceFilter('all')
    setGenerationMode('balanced')
    setDraftTeams(null)
    setBalanceScore(null)
    setEditingSessionId(null)
    setUndoStack([])
    setLockedColorKeys([])
    setShowConfirmation(false)
    setMessage('יצאת מחלוקת הכוחות. כל הבחירות שלא נשמרו אופסו.')
    clearDraft('football-team-draft')
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }
  function cancelEdit() { setSelectedColorKeys(defaultKits(teamCount)); forgetPair(); setEditingSessionId(null); setDraftTeams(null); setBalanceScore(null); setSelectedIds([]); setUndoStack([]); setLockedColorKeys([]); setShowConfirmation(false); setRoundNumber(nextRoundNumber); setMessage('העריכה בוטלה. החלוקה השמורה לא השתנתה.') }

  async function loadPrivateData() {
    if (demo) { setLoading(false); return }
    setLoading(true)
    setLoadFailed(false)
    const [ratingsRes, sessionsRes] = await Promise.all([
      supabase.from('player_ratings').select('*'),
      supabase.from('training_sessions').select('*').order('round_number', { ascending: false, nullsFirst: false }).order('session_date', { ascending: false }).limit(200),
    ])

    if (ratingsRes.error || sessionsRes.error) {
      setLoadFailed(true)
      setMessage(`שגיאה: ${ratingsRes.error?.message || sessionsRes.error?.message}`)
      setLoading(false)
      return
    }

    const nextSessions = sessionsRes.data || []
    let nextAssignments = []
    if (nextSessions.length) {
      const { data, error } = await loadPages(()=>supabase.from('training_assignments').select('*').in('session_id', nextSessions.map(s => s.id)).order('session_id').order('player_id'))
      if (error) {setLoadFailed(true); setMessage(`שגיאה: ${error.message}`); setLoading(false); return}
      else nextAssignments = data || []
    }

    setRatings(Object.fromEntries((ratingsRes.data || []).map(r => [r.player_id, r])))
    setSessions(nextSessions)
    setAssignments(nextAssignments)
    setLoading(false)
  }

  useEffect(() => { loadPrivateData() }, [])

  const nextRoundNumber = useMemo(() => {
    const savedRounds = sessions.map(s => Number(s.round_number || 0))
    const leagueRounds = rounds.map(r => Number(r.round_number || 0))
    return Math.max(0, ...savedRounds, ...leagueRounds) + 1
  }, [sessions, rounds])

  useEffect(() => {
    if (demo || !hydrated || loading || loadFailed || editingSessionId) return
    if (Number(roundNumber) < nextRoundNumber) {
      if (selectedIds.length || draftTeams) {
        setMessage('המחזור שבטיוטה כבר נשמר. בחר מחזור חדש או חזור להיסטוריה לפני אישור.')
        return
      }
      forgetPair()
      setSelectedIds([])
      setTeamCount(4)
      setSelectedColorKeys(defaultKits(4))
      setPreferredSize(5)
      setDraftTeams(null)
      setBalanceScore(null)
      setUndoStack([])
      setLockedColorKeys([])
      setShowConfirmation(false)
      setRoundNumber(nextRoundNumber)
      clearDraft('football-team-draft')
    }
  }, [hydrated, loading, nextRoundNumber, roundNumber, editingSessionId, editSessionId])

  const guestIds = useMemo(() => new Set(players.filter(isGuestPlayer).map(p => p.id)), [players])
  const teammateHistory = useMemo(() => buildRecentTeammateHistory(sessions.filter(s => s.id !== editingSessionId && s.status === 'confirmed'), assignments, guestIds), [sessions, assignments, editingSessionId, guestIds])
  const selectedPlayers = useMemo(() => selectedIds.map(id => activePlayers.find(p => p.id === id)).filter(Boolean), [selectedIds, activePlayers])
  const mandatoryRoundPair = pair.round === roundNumber && pair.a && pair.b && pair.a !== pair.b ? [pair.a, pair.b] : null
  const bothPairMembersSelected = Boolean(mandatoryRoundPair?.every(id => selectedIds.includes(id)))
  const visiblePlayers = useMemo(() => {
    const q = search.trim().toLowerCase()
    return activePlayers.filter(p => (!q || fullName(p).toLowerCase().includes(q)) && (attendanceFilter === 'all' || (attendanceFilter === 'selected' ? selectedIds.includes(p.id) : !selectedIds.includes(p.id))))
  }, [activePlayers, search, attendanceFilter, selectedIds])

  const activeTeamDefs = useMemo(() => TEAM_COLORS.filter(t => selectedColorKeys.includes(t.key)).slice(0, teamCount), [selectedColorKeys, teamCount])
  const desiredTotal = preferredSize * teamCount
  const actualCaps = capacitiesFor(selectedPlayers.length, teamCount)
  const extraVsTarget = selectedPlayers.length - desiredTotal

  function pushUndo() { setUndoStack(prev => [...prev.slice(-19), { draftTeams, selectedColorKeys, balanceScore, lockedColorKeys, selectedIds }]) }
  function undoLast() {
    const previous = undoStack[undoStack.length - 1]
    if (!previous) return
    setDraftTeams(previous.draftTeams); setSelectedColorKeys(previous.selectedColorKeys); setBalanceScore(previous.balanceScore); setLockedColorKeys(previous.lockedColorKeys); setSelectedIds(previous.selectedIds)
    setUndoStack(prev => prev.slice(0, -1))
  }

  function changeTeamCount(nextCount) {
    if (teamCount===Number(nextCount)) return
    if (draftTeams && !window.confirm('שינוי מספר הקבוצות יאפס את החלוקה. להמשיך?')) return
    const count = Number(nextCount)
    setTeamCount(count)
    setSelectedColorKeys(prev => {
      if (count===3 || count===4) return defaultKits(count)
      const kept = TEAM_COLORS.filter(t => prev.includes(t.key)).map(t => t.key).slice(0, count)
      const missing = TEAM_COLORS.map(t => t.key).filter(key => !kept.includes(key))
      return [...kept, ...missing.slice(0, Math.max(0, count - kept.length))]
    })
    setDraftTeams(null)
    setBalanceScore(null)
    setLockedColorKeys([])
    setUndoStack([])
    setShowConfirmation(false)
  }

  function changeDraftTeamColor(oldKey, newKey) {
    if (oldKey === newKey || !draftTeams) return
    if (selectedColorKeys.includes(newKey)) {
      setMessage('הצבע הזה כבר בשימוש בקבוצה אחרת. בחר צבע שאינו בשימוש.')
      return
    }
    pushUndo()
    setDraftTeams(prev => {
      if (!prev) return prev
      const next = { ...prev, [newKey]: prev[oldKey] || [] }
      delete next[oldKey]
      return next
    })
    setSelectedColorKeys(prev => prev.map(key => key === oldKey ? newKey : key))
    setLockedColorKeys(prev=>prev.map(key=>key===oldKey ? newKey : key))
    if (vacantTeamRef.current===oldKey) vacantTeamRef.current=newKey
    setMessage('צבע הקבוצה עודכן. הרכב השחקנים נשאר ללא שינוי.')
  }

  function toggleTeamColor(key) {
    if (!selectedColorKeys.includes(key) && selectedColorKeys.length >= teamCount) {
      setMessage('כל הצבעים נבחרו. אפשר להחליף צבע בכותרת הקבוצה בלי למחוק את החלוקה.')
      return
    }
    if (draftTeams && !window.confirm('שינוי רשימת הצבעים יאפס את החלוקה. להמשיך?')) return
    setLockedColorKeys([]); setUndoStack([]); vacantTeamRef.current=null
    setSelectedColorKeys(prev => {
      if (prev.includes(key)) return prev.filter(x => x !== key)
      if (prev.length >= teamCount) return prev
      return [...prev, key]
    })
    setDraftTeams(null)
    setBalanceScore(null)
  }

  function togglePlayer(id) {
    const wasSelected = selectedIds.includes(id)
    if (draftTeams && (wasSelected ? lockedColorKeys.some(key=>draftTeams[key]?.some(p=>p.id===id)) : lockedColorKeys.length===teamCount)) {
      setMessage('יש לפתוח את הנעילה לפני שינוי הסגל.'); return
    }
    if (wasSelected && (id===pair.a || id===pair.b)) forgetPair()
    pushUndo()
    setSelectedIds(prev => wasSelected ? prev.filter(x => x !== id) : [...prev, id])
    setShowConfirmation(false)

    // Preserve a manually arranged or saved lineup when the attendance list changes.
    // Previously clearing draftTeams here destroyed every team after one player was removed.
    if (!draftTeams) return
    const next = Object.fromEntries(activeTeamDefs.map(t => [t.key, [...(draftTeams[t.key] || [])]]))
    if (wasSelected) {
      const source = activeTeamDefs.find(t => next[t.key].some(player => player.id === id))
      if (source) {
        next[source.key] = next[source.key].filter(player => player.id !== id)
        vacantTeamRef.current = source.key
      }
      setMessage('השחקן הוסר. שאר הקבוצות נשמרו; אפשר לבחור מחליף.')
    } else {
      const player = activePlayers.find(p => p.id === id)
      if (!player) return
      const target = (vacantTeamRef.current && activeTeamDefs.find(t => !lockedColorKeys.includes(t.key) && t.key === vacantTeamRef.current))
        || activeTeamDefs.filter(t=>!lockedColorKeys.includes(t.key)).sort((a,b) => next[a.key].length - next[b.key].length)[0]
      if (!target) return
      const safeRating = guestSkillProfile(player) || ratingForGeneration(ratings[id])
      next[target.key].push({ ...player, rating: safeRating, overall: overallRating(safeRating) ?? 5 })
      vacantTeamRef.current = null
      setMessage(`${fullName(player)} נוסף לקבוצה ${target.name}. שאר ההרכבים נשמרו.`)
    }
    setDraftTeams(next)
    recalc(next)
  }

  async function generate() {
    setMessage('')
    setGenerating(true)

    // Give React one frame to show the loading state before the balancing loop starts.
    await new Promise(resolve => setTimeout(resolve, 0))

    try {
      if (activeTeamDefs.length !== teamCount) {
        setMessage(`שגיאה: צריך לבחור בדיוק ${teamCount} צבעי קבוצות.`)
        return
      }

      if (selectedPlayers.length < teamCount) {
        setMessage(`שגיאה: צריך לבחור לפחות ${teamCount} שחקנים כדי ליצור ${teamCount} קבוצות.`)
        return
      }

      // Missing/partial ratings should never make the button look broken.
      // For balancing only, unrated players receive a neutral temporary rating of 5.
      const unrated = selectedPlayers.filter(p => !isGuestPlayer(p) && !ratingComplete(ratings[p.id]))
      const enriched = selectedPlayers.map(p => {
        const safeRating = guestSkillProfile(p) || ratingForGeneration(ratings[p.id])
        return { ...p, rating: safeRating, overall: overallRating(safeRating) ?? 5 }
      })

      const lockedTeams = Object.fromEntries(lockedColorKeys.filter(key => draftTeams?.[key]).map(key => [key, draftTeams[key]]))
      const result = generateBalancedTeams(enriched, teammateHistory, activeTeamDefs, generationMode, lockedTeams, bothPairMembersSelected ? mandatoryRoundPair : null, !!pair.apart)
      if (!result) {
        setMessage('שגיאה: לא הצלחנו ליצור חלוקה. נסה שוב.')
        return
      }

      if (draftTeams) pushUndo()
      setDraftTeams(Object.fromEntries(activeTeamDefs.map((team, i) => [team.key, result.teams[i]])))
      setBalanceScore(result.evaluation.balanceScore)
      requestAnimationFrame(()=>document.querySelector('.tb-results')?.scrollIntoView({block:'start'}))

      if (unrated.length) {
        const names = unrated.slice(0, 3).map(fullName).join(', ')
        const more = unrated.length > 3 ? ` ועוד ${unrated.length - 3}` : ''
        setMessage(`שים לב: ל-${unrated.length} שחקנים חסרים נתונים מלאים (${names}${more}). לצורך החלוקה בלבד הם חושבו זמנית ברמה 5.0. מומלץ להשלים להם נתונים בניהול שחקנים.`)
      }
    } catch (err) {
      console.error('Team generation failed', err)
      setMessage(`שגיאה ביצירת החלוקה: ${err?.message || 'אירעה תקלה לא צפויה.'}`)
    } finally {
      setGenerating(false)
    }
  }

  function recalc(nextTeams) {
    const arrays = activeTeamDefs.map(t => nextTeams[t.key] || [])
    const result = evaluateTeams(arrays, teammateHistory, generationMode)
    setBalanceScore(result.balanceScore)
  }

  function movePlayer(playerId, targetColor) {
    if (!draftTeams) return
    if (bothPairMembersSelected && mandatoryRoundPair.includes(playerId)) {
      const other = mandatoryRoundPair.find(id=>id!==playerId)
      if (draftTeams[targetColor].some(p=>p.id===other) === Boolean(pair.apart)) {
        setMessage('ההעברה מנוגדת לכלל הצמד. בטל את הכלל כדי להעביר שחקן.'); return
      }
    }
    if (lockedColorKeys.includes(targetColor) || activeTeamDefs.some(t => lockedColorKeys.includes(t.key) && (draftTeams[t.key] || []).some(p => p.id === playerId))) { setMessage('הקבוצה נעולה. פתח את הנעילה לפני העברת שחקנים.'); return }
    pushUndo()
    const next = Object.fromEntries(activeTeamDefs.map(t => [t.key, [...(draftTeams[t.key] || [])]]))
    let moving = null
    activeTeamDefs.forEach(t => {
      const index = next[t.key].findIndex(p => p.id === playerId)
      if (index >= 0) moving = next[t.key].splice(index, 1)[0]
    })
    if (moving) next[targetColor].push(moving)
    setDraftTeams(next)
    recalc(next)
  }

  function handleDrop(event, targetColor) {
    event.preventDefault()
    const playerId = event.dataTransfer.getData('text/player-id')
    if (playerId) movePlayer(playerId, targetColor)
  }

  function containsDeletedPlayer(sessionId) {
    return players.some(p=>p.deleted_at && assignments.some(a=>a.session_id===sessionId && a.player_id===p.id))
  }
  const deletedParticipantMessage = 'בחלוקה זו יש שחקן שנמחק. כדי לערוך אותה יש לשחזר אותו תחילה בניהול שחקנים.'
  function validateTeams() {
    if (editingSessionId && containsDeletedPlayer(editingSessionId)) return deletedParticipantMessage
    if (!draftTeams) return 'לא נוצרה חלוקה.'
    if (!editingSessionId && Number(roundNumber)<nextRoundNumber) return 'המחזור כבר נשמר. בחר מספר חדש או פתח מההיסטוריה.'
    if (activeTeamDefs.length !== teamCount) return 'מספר צבעי הקבוצות אינו תואם.'
    const ids = activeTeamDefs.flatMap(team => (draftTeams[team.key] || []).map(p => p.id))
    if (ids.length !== selectedIds.length || new Set(ids).size !== ids.length || selectedIds.some(id => !ids.includes(id))) return 'חסרים שחקנים או שיש שחקן שמופיע ביותר מקבוצה אחת.'
    if (activeTeamDefs.some(team => !draftTeams[team.key]?.length)) return 'אחת הקבוצות ריקה.'
    if (bothPairMembersSelected && pairIsTogether(Object.values(draftTeams),mandatoryRoundPair) === Boolean(pair.apart)) {
      return 'החלוקה אינה עומדת בכלל הצמד שנבחר. צור חלוקה אחרת או בטל את הכלל.'
    }
    return ''
  }
  function reportSaveError(error, prefix = 'שמירת החלוקה נכשלה') {
    const text = typeof error === 'string' ? error : (error?.message || 'שגיאה לא ידועה')
    const hint = error?.code === '23514' ? ' ייתכן שמסד הנתונים עדיין מגביל את מספר הקבוצות או את צבעי החולצות.' : error?.code === '42501' ? ' בדוק את הרשאות מנהל המערכת.' : ''
    const message = `${prefix}: ${text}${hint}`
    setSaveError(message)
    setMessage(`שגיאה: ${message}`)
    setSaving(false)
    requestAnimationFrame(()=>document.querySelector('.tb-save-error')?.scrollIntoView({block:'center'}))
  }

  async function confirmTeams() {
    if (saving) return
    setSaveError('')
    const validation = validateTeams()
    if (validation) { reportSaveError(validation, 'יש לתקן את החלוקה לפני השמירה'); setShowConfirmation(false); return }
    if (!showConfirmation) {
      setShowConfirmation(true)
      requestAnimationFrame(()=>document.querySelector('.tb-confirm-summary')?.scrollIntoView({block:'center'}))
      return
    }
    if (!draftTeams) return
    if (demo) {
      setShowConfirmation(false)
      setPreview({demo:true,status:'confirmed',team_count:teamCount,selected_team_colors:activeTeamDefs.map(t=>t.key)})
      window.scrollTo(0,0)
      return
    }
    setSaving(true)
    setMessage('')

    const number = Number(roundNumber)
    if (!number || number < 1) {
      setSaving(false)
      setMessage('שגיאה: מספר המחזור אינו תקין.')
      return
    }
    if (activeTeamDefs.length !== teamCount) {
      setSaving(false)
      setMessage(`שגיאה: צריך לבחור בדיוק ${teamCount} צבעי קבוצות.`)
      return
    }

    const sessionPayload = {
      round_number: number,
      session_date: sessionDate,
      preferred_team_size: preferredSize,
      team_count: teamCount,
      selected_team_colors: activeTeamDefs.map(t => t.key),
      selected_count: selectedPlayers.length,
      balance_score: balanceScore,
      status: 'confirmed',
    }

    const entries = activeTeamDefs.flatMap(team => draftTeams[team.key].map((player,index)=>({
      player_id:player.id, team_color:team.key, team_position:index+1
    })))
    try {
      const {data,error} = await supabase.rpc('vra_save_teams', {
        fixture:sessionPayload, entries, editing:editingSessionId, expected:editingSessionId ? editRevision : 0
      })
      if (error || !data?.id) {reportSaveError(error || 'לא התקבל אישור לשמירה. בדוק את ההיסטוריה.');return}
    } catch (error) {reportSaveError(error);return}
    const wasEditing = Boolean(editingSessionId)
    setSaveError('')
    setMessage(wasEditing ? `חלוקת מחזור ${number} עודכנה בהצלחה ✅` : `חלוקת מחזור ${number} אושרה ונשמרה בהיסטוריה ✅`)
    setSaving(false)
    setDraftTeams(null)
    setBalanceScore(null)
    forgetPair()
    setSelectedIds([])
    setEditingSessionId(null)
    setShowConfirmation(false)
    setUndoStack([])
    setLockedColorKeys([])
    clearDraft('football-team-draft')
    setSavedNumber(number)
    if (teamCount===3 || teamCount===4) setSelectedColorKeys(defaultKits(teamCount))
    await loadPrivateData()
    if (!wasEditing) {
      setRoundNumber(number + 1)
      setSearch(''); setAttendanceFilter('all')
    }
    window.scrollTo(0,0)
  }

  useEffect(() => {
    if (!hydrated || !editSessionId || loading || !players.length || handledDirectEdit.current === editSessionId) return
    const target = sessions.find(session => session.id === editSessionId)
    handledDirectEdit.current = editSessionId
    if (!target) {
      setMessage('לא נמצאה חלוקה לעריכה. אפשר לבחור מחזור מתוך ההיסטוריה למטה.')
      return
    }
    const unsaved = readDraft()
    if (unsaved.editingSessionId === editSessionId && unsaved.editRevision === target.revision && unsaved.draftTeams) return
    if (hasMeaningfulTeamDraft(unsaved)
        && !window.confirm('יש חלוקה לא שמורה במכשיר הזה. לפתוח את המחזור מהארכיון ולדרוס את הטיוטה?')) {
      setMessage('הטיוטה המקומית נשמרה. לא נטענה חלוקה אחרת.')
      return
    }
    loadSavedSession(target)
  }, [hydrated, editSessionId, loading, sessions, assignments, ratings, players])

  function loadSavedSession(session) {
    if (containsDeletedPlayer(session.id)) {
      setMessage(deletedParticipantMessage)
      window.scrollTo({top:0,behavior:'instant'})
      return
    }
    forgetPair()
    setEditRevision(session.revision || 0)
    const rows = assignments.filter(a => a.session_id === session.id)
    const savedColors = TEAM_COLORS.filter(t => rows.some(r => r.team_color === t.key)).map(t => t.key)
    const savedTeamCount = Number(session.team_count || savedColors.length || 4)
    const finalColors = savedColors.length ? savedColors : defaultKits(savedTeamCount)
    const nextTeams = Object.fromEntries(finalColors.map(key => [key, []]))
    rows.sort((a, b) => (a.team_position || 0) - (b.team_position || 0)).forEach(row => {
      const player = activePlayers.find(p => p.id === row.player_id)
      if (!player || !nextTeams[row.team_color]) return
      const safeRating = guestSkillProfile(player) || ratingForGeneration(ratings[player.id])
      nextTeams[row.team_color].push({ ...player, rating: safeRating, overall: overallRating(safeRating) ?? 5 })
    })
    setDraftTeams(nextTeams)
    setSelectedIds(rows.map(r => r.player_id))
    setTeamCount(savedTeamCount)
    setSelectedColorKeys(finalColors)
    setPreferredSize(session.preferred_team_size)
    setSessionDate(session.session_date)
    setRoundNumber(session.round_number || nextRoundNumber)
    setBalanceScore(Number(session.balance_score || 0))
    setEditingSessionId(session.id)
    setLockedColorKeys([]); setUndoStack([]); setShowConfirmation(false)
    setMessage(`חלוקת מחזור ${session.round_number || '—'} נטענה לעריכה. לאחר השינויים לחץ על אישור ושמירה.`)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }


  // The live editor stays mounted in memory, including any unsaved edits.
  if (demoOpen) return <TeamBuilder players={demoPlayers} exitDemo={()=>switchDemo(false)}/>
  const demoHeader = demo && <div className="lineup-demo-head">
    <div><strong>מצב הדגמה</strong><small>שחקני דמה · ללא שמירה</small></div>
    <button type="button" onClick={exitDemo}>יציאה מהדגמה</button>
  </div>
  if (preview) return <section className="team-builder">
    {demoHeader}
    <div className="status">החלוקה מוכנה · {selectedIds.length} שחקנים · {teamCount} קבוצות</div>
    <OpeningDraw session={preview} colors={TEAM_COLORS}/>
    <button type="button" className="secondary demo-edit" onClick={()=>setPreview(null)}>חזרה לחלוקה</button>
  </section>
  if (loadFailed) return <section className="team-builder"><div className="notice error-box" role="alert">לא התקבלו כל נתוני החלוקה. הטיוטה נשמרה ללא שינוי. <button type="button" onClick={()=>void loadPrivateData()}>נסה שנית</button></div></section>
  return (
    <section className="team-builder">
      <div className="section-title tb-title">
        <div><span className="eyebrow">ADMIN • פרטי</span><h1>חלוקת כוחות</h1><p>סמן את השחקנים במגרש וצור קבוצות.</p></div>
      </div>

      {draftFailed && <div role="alert" className="notice error-box">הטיוטה לא נשמרה במכשיר. השאר את המסך פתוח עד לאישור החלוקה.</div>}
      {message && <div className={`tb-message ${message.startsWith('שגיאה') ? 'error-box' : 'status'}`}>{message}</div>}

      {showDraw && <OpeningDraw key={drawSession.id+'-'+drawSession.revision}
        session={drawSession} colors={TEAM_COLORS}
        onSaved={order=>setSessions(list=>list.map(s=>s.id===drawSession.id ? {...s,opening_order:order} : s))}/>}
      {savedNumber && !rounds.some(r=>Number(r.round_number)===savedNumber) && onResult && !editingSessionId && !selectedIds.length && <button className="primary vra-finish" onClick={()=>onResult(savedNumber)}>לעדכון תוצאת מחזור {savedNumber} ←</button>}
      {demo ? <>
        {demoHeader}
        <div className="demo-controls">
          <strong>לכמה קבוצות לחלק?</strong>
          <div>{[3,4].map(n=><button key={n} type="button" aria-pressed={teamCount===n} onClick={()=>changeTeamCount(n)}>{n} קבוצות</button>)}</div>
          <button type="button" className="primary" disabled={generating} onClick={generate}>{generating?'מחשב…':'צור חלוקה לדוגמה'}</button>
          <small>נבחרו {selectedIds.length} שחקנים. אפשר לשנות את הבחירה למטה.</small>
        </div>
      </> : <>
      <button type="button" className="lineup-demo" disabled={saving || generating || loading} onClick={()=>switchDemo(true)}>
        <b>מצב הדגמה</b><span>חלוקה והגרלה בלי שמירה ←</span>
      </button>
      <div className="card tb-round-setup">
        <div><span className="eyebrow">שלב 1</span><h2>מחזור ותאריך</h2><p>{editingSessionId ? 'עריכת מחזור שמור דרך הארכיון. מספר המחזור נעול.' : `מחזור חדש מתחיל ב־${nextRoundNumber}. מחזורים קודמים נעולים לעריכה דרך הארכיון.`}</p></div>
        <div className="tb-round-fields">
          <label className="tb-round-number-label">מספר מחזור<div className="tb-round-stepper" role="group" aria-label="בחירת מספר מחזור">
            <button type="button" aria-label="מחזור קודם" disabled={loading || Boolean(editingSessionId) || Number(roundNumber) <= nextRoundNumber} onClick={() => {forgetPair();setRoundNumber(n => Math.max(nextRoundNumber, (Number(n) || nextRoundNumber) - 1))}}>‹</button>
            <span aria-live="polite">{roundNumber}</span>
            <button type="button" aria-label="מחזור הבא" disabled={loading || Boolean(editingSessionId)} onClick={() => {forgetPair();setRoundNumber(n => Math.max(nextRoundNumber, Number(n) || nextRoundNumber) + 1)}}>›</button>
          </div></label>
          <label>תאריך<input type="date" value={sessionDate} onChange={e => setSessionDate(e.target.value)} /></label>
        </div>
      </div>

      </>}
      <div className="card tb-attendance">
        <div className="tb-list-head">
          <div><span className="eyebrow">שלב 2</span><h2>מי הגיע למגרש?</h2></div>
          <input type="search" aria-label="חיפוש שחקן במגרש" placeholder="חיפוש שחקן…" value={search} onChange={e => setSearch(e.target.value)} />
        </div>

        <div className="tb-attendance-toolbar"><span className="tb-attendance-toolbar-title">הצג שחקנים</span><div className="tb-filter-buttons tb-attendance-filters">{[['all','כולם'],['selected','סומנו'],['unselected','לא סומנו']].map(([key,label]) => <button type="button" key={key} className={attendanceFilter === key ? 'active' : ''} onClick={() => setAttendanceFilter(key)}>{label}{key === 'selected' ? ` (${selectedIds.length})` : ''}</button>)}</div></div>
        {loading ? <div className="empty">טוען נתונים…</div> : visiblePlayers.map(player => {
          const rating = ratings[player.id]
          const overall = isGuestPlayer(player) ? guestLevel(player) : overallRating(rating)
          const position = POSITION_OPTIONS.find(([value]) => value === rating?.preferred_position)?.[1]
          const selectionIndex = selectedIds.indexOf(player.id) + 1
          return (
            <div className={`tb-player-row ${selectedIds.includes(player.id) ? 'selected' : ''} ${isCoach(player) ? 'coach-row' : ''} ${isGuestPlayer(player) ? 'guest-player-row' : ''}`} key={player.id} onClick={() => togglePlayer(player.id)}>
              <label className="tb-check" onClick={e => e.stopPropagation()}><input type="checkbox" aria-label={fullName(player)} checked={selectedIds.includes(player.id)} onChange={() => togglePlayer(player.id)} /><span /></label>
              <span className={`tb-selection-order ${selectionIndex ? 'visible' : ''}`}>{selectionIndex || ''}</span>
              {isCoach(player) ? <CoachAvatar /> : isGuestPlayer(player) ? <GuestAvatar /> : <img src={player.photo_url || avatarFallback(fullName(player))} alt="" />}
              <div className="tb-player-name"><b>{guestDisplayName(player)}</b><small>{isGuestPlayer(player) ? `⚽ ${guestBadge(player)} · לחלוקה בלבד` : isCoach(player) ? 'מאמן • לפי הצורך' : position || 'ללא עמדה'}</small></div>
              <div className={`tb-overall ${ratingLevelClass(overall)}`}><b>{overall ?? '—'}</b><small>{overall ? 'רמה כללית' : 'חסר דירוג'}</small></div>

            </div>
          )
        })}
      </div>

      <div className="tb-mobile-attendance"><b>נבחרו {selectedIds.length} שחקנים</b><button type="button" onClick={() => document.querySelector('.tb-controls-after-attendance')?.scrollIntoView({behavior:'smooth'})}>המשך לחלוקה ↓</button></div>
      <div className="tb-attendance-total" role="status">סה״כ סומנו עד עכשיו <strong>{selectedPlayers.length}</strong> שחקנים</div>
      <div className="card tb-controls tb-controls-after-attendance">
        <div>
          <span className="eyebrow">שלב 3</span>
          <h2>כמות קבוצות</h2>
          <div className="tb-size-buttons tb-team-count-buttons">
            {(demo ? [3,4] : [2, 3, 4, 5, 6]).map(count => <button type="button" className={teamCount === count ? 'selected' : ''} key={count} onClick={() => changeTeamCount(count)}>{count}</button>)}
          </div>
        </div>
        <div className="tb-selection-summary">
          <b>נבחרו {selectedPlayers.length} שחקנים</b>
          <span>{teamCount} קבוצות במשחק</span>
        </div>
      </div>

      <div className="card tb-controls tb-controls-after-attendance">
        <div>
          <span className="eyebrow">שלב 4</span>
          <h2>כמות שחקנים פר קבוצה</h2>
          <div className="tb-size-buttons">
            {[4, 5, 6].map(size => <button type="button" className={preferredSize === size ? 'selected' : ''} key={size} onClick={() => { setPreferredSize(size) }}>{size}</button>)}
          </div>
        </div>
        <div className="tb-selection-summary">
          <b>נבחרו {selectedPlayers.length} שחקנים</b>
          <span>יעד: {teamCount} קבוצות × {preferredSize} = {desiredTotal} שחקנים</span>
          <small>בפועל לפי הנוכחות: {actualCaps.join(' / ')} שחקנים בקבוצות</small>
          {extraVsTarget > 0 && <em>יש {extraVsTarget} שחקני אקסטרה — הקבוצות הגדולות יקבלו ממוצע יכולת נמוך יותר.</em>}
          {extraVsTarget < 0 && <em>חסרים {Math.abs(extraVsTarget)} שחקנים ליעד שבחרת; עדיין אפשר ליצור חלוקה לפי מי שהגיע.</em>}
          {extraVsTarget === 0 && selectedPlayers.length > 0 && <em className="ready">הכמות מתאימה בדיוק ליעד ✅</em>}
        </div>
      </div>

      <div className="card tb-color-step">
        <div>
          <span className="eyebrow">שלב 5</span>
          <h2>בחירת צבעי חולצות</h2>
          <p>בחר בדיוק {teamCount} צבעים מתוך ששת צבעי המדים.</p>
        </div>
        <div className="tb-color-buttons">
          {TEAM_COLORS.map(team => {
            const selected = selectedColorKeys.includes(team.key)
            return <button type="button" key={team.key} className={`team-${team.key} ${selected ? 'selected' : ''}`} onClick={() => toggleTeamColor(team.key)}>{team.name}</button>
          })}
        </div>
        <small className="tb-color-hint">נבחרו {selectedColorKeys.length} מתוך {teamCount}</small>
      </div>

      <div className="card tb-mode-selector"><b>מצב חלוקה</b><div className="tb-filter-buttons">{[['balanced','מאוזן ומשולב'],['skill','איזון מקסימלי'],['variety','גיוון מקסימלי']].map(([key,label]) => <button type="button" key={key} className={generationMode === key ? 'active' : ''} onClick={() => setGenerationMode(key)}>{label}</button>)}</div></div>
      {selectedPlayers.length>=2 && <details className="vra-pair card">
        <summary>כלל לצמד במחזור הזה בלבד{bothPairMembersSelected && ' · פעיל'}</summary>
        <div>{['a','b'].map((key,i)=><select aria-label={'שחקן '+(i+1)} key={key} value={pair.round===roundNumber ? pair[key]||'' : ''} onChange={e=>setPair({...pair.round===roundNumber?pair:{},round:roundNumber,[key]:e.target.value})}>
          <option value="">בחר שחקן {i+1}</option>
          {selectedPlayers.filter(p=>!isGuestPlayer(p) && (pair.round!==roundNumber || p.id!==pair[i?'a':'b'])).map(p=><option key={p.id} value={p.id}>{fullName(p)}</option>)}
        </select>)}</div>
        <div><button type="button" aria-pressed={!pair.apart} onClick={()=>setPair({...pair,apart:false})}>יחד</button>
        <button type="button" aria-pressed={!!pair.apart} onClick={()=>setPair({...pair,apart:true})}>בנפרד</button>
        <button type="button" onClick={forgetPair}>נקה</button></div>
        <small>הכלל יופעל ביצירת החלוקה הבאה אם שני השחקנים מסומנים.</small>
      </details>}
      <div className="tb-generate-row">
        <button type="button" className="primary tb-generate" disabled={generating} onClick={() => void generate()}>{generating ? 'מחשב חלוקה…' : '⚖️ צור חלוקה מאוזנת'}</button>
        <small className={`tb-generate-readiness ${(selectedPlayers.length >= teamCount && activeTeamDefs.length === teamCount) ? 'ready' : ''}`}>
          {selectedPlayers.length < teamCount
            ? `בחר לפחות ${teamCount} שחקנים כדי ליצור ${teamCount} קבוצות.`
            : activeTeamDefs.length !== teamCount
              ? `בחר בדיוק ${teamCount} צבעי חולצות.`
              : `מוכן לחלוקה · ${selectedPlayers.length} שחקנים • ${teamCount} קבוצות • ${activeTeamDefs.map(t => t.name).join(', ')}`}
        </small>
      </div>

      {draftTeams && (
        <div className="tb-results">
          <div className="tb-results-head">
            <div><span className="eyebrow">תוצאה</span><h2>חלוקה מאוזנת נוצרה</h2></div>
            <div className="balance-score">מדד איזון <b>{balanceScore}</b></div>
          </div>

          <button className="vra-pitch-button" type="button" onClick={()=>pitch.current?.showModal()}>הצגה במגרש · שמות וצבעים בלבד</button>
          <dialog className="vra-pitch" ref={pitch} aria-labelledby="pitch-title">
            <header><div><small>ותיקי רמת אפעל · {demo?'הדגמה':'טיוטה'}</small><h2 id="pitch-title">מחזור {roundNumber} · {selectedIds.length} שחקנים</h2></div>
              <button type="button" onClick={()=>pitch.current.close()}>חזרה לעריכה</button></header>
            <div>{activeTeamDefs.map(team=><section key={team.key}>
              <h3><i className={'vra-'+team.key}/>{team.name}</h3>
              {(draftTeams[team.key]||[]).map(player=><div key={player.id}>{guestDisplayName(player)}</div>)}
            </section>)}</div>
          </dialog>
          <div className="tb-team-grid">
            {activeTeamDefs.map(team => {
              const teamPlayers = draftTeams[team.key] || []
              const avg = teamPlayers.length ? Math.round(average(teamPlayers.map(p => p.overall)) * 10) / 10 : 0
              return (
                <div className={`tb-team-card team-${team.key}`} key={team.key} onDragOver={e => e.preventDefault()} onDrop={e => handleDrop(e, team.key)}>
                  <div className="tb-team-head"><button type="button" className="tb-lock-button" aria-pressed={lockedColorKeys.includes(team.key)} onClick={() => setLockedColorKeys(prev => prev.includes(team.key) ? prev.filter(k => k !== team.key) : [...prev, team.key])}>{lockedColorKeys.includes(team.key) ? '🔒 נעולה' : '🔓 נעילה'}</button><label className="tb-team-color-label"><span className="sr-only">צבע הקבוצה</span><select aria-label="שינוי צבע הקבוצה" value={team.key} onChange={e => changeDraftTeamColor(team.key, e.target.value)}>{TEAM_COLORS.map(option => <option key={option.key} value={option.key} disabled={option.key !== team.key && selectedColorKeys.includes(option.key)}>{option.name}</option>)}</select></label><b>{avg || '—'}</b></div>
                  <div className="tb-team-players">
                    {teamPlayers.map(player => (
                      <div className="tb-team-player" draggable onDragStart={e => e.dataTransfer.setData('text/player-id', player.id)} key={player.id}>
                        {isCoach(player) ? <CoachAvatar /> : isGuestPlayer(player) ? <GuestAvatar /> : <img src={player.photo_url || avatarFallback(fullName(player))} alt="" />}
                        <span><b>{fullName(player)}</b><small>{player.overall}</small></span>
                        <select aria-label={`העבר את ${fullName(player)} לקבוצה`} value={team.key} onChange={e => movePlayer(player.id, e.target.value)}>
                          {activeTeamDefs.map(option => <option key={option.key} value={option.key}>{option.name}</option>)}
                        </select>
                      </div>
                    ))}
                    {!teamPlayers.length && <div className="tb-drop-hint">גרור שחקן לכאן</div>}
                  </div>
                  <div className="tb-team-foot">{teamPlayers.length} שחקנים</div>
                </div>
              )
            })}
          </div>

          {saveError && <div className="tb-save-error" role="alert"><strong>לא ניתן היה לשמור את החלוקה</strong><p>{saveError}</p><small>השחקנים שסידרת עדיין בטיוטה. אל תלחץ על ״יציאה מחלוקה״.</small></div>}
          <div className="tb-results-actions">
            <button type="button" className="secondary" disabled={!undoStack.length} onClick={undoLast}>↶ בטל פעולה אחרונה</button>
            {editingSessionId && <button type="button" className="secondary" disabled={saving} onClick={cancelEdit}>ביטול עריכה</button>}
            <button type="button" className="secondary" disabled={generating} onClick={generate}>{generating ? 'מחשב…' : '↻ צור חלוקה אחרת'}</button>
            <button type="button" className="tb-exit-allocation" disabled={saving || generating} onClick={exitAllocation}>{demo?'יציאה מהדגמה':'✕ יציאה מחלוקה'}</button>
            <button type="button" className="primary compact" disabled={saving} onClick={confirmTeams}>{demo ? 'אישור חלוקת הדגמה' : saving ? 'שומר…' : editingSessionId ? '✓ שמירת השינויים' : '✓ אישור ושמירת החלוקה'}</button>
          </div>
          {showConfirmation && <div className="card tb-confirm-summary" role="dialog" aria-label="אישור חלוקה"><h3>{demo?'הדגמה בלבד · ללא שמירה':'סיכום לפני שמירה'}</h3><p>{!demo && <>מחזור {roundNumber} · {sessionDate} · </>} {selectedIds.length} שחקנים · {teamCount} קבוצות</p><p>{activeTeamDefs.map(t => `${t.name}: ${draftTeams[t.key]?.length || 0}`).join(' | ')}</p><p>קבוצות עם שחקן נוסף מותרות כאשר מספר השחקנים אינו מתחלק באופן שווה.</p><button type="button" className="secondary" onClick={() => setShowConfirmation(false)}>חזרה לעריכה</button> <button type="button" className="primary compact" onClick={confirmTeams} disabled={saving}>{demo ? 'אישור ומעבר להגרלה' : saving ? 'שומר…' : 'אשר ושמור סופית'}</button></div>}
        </div>
      )}

      {!demo && <div className="card tb-history">
        <div className="tb-history-head"><div><span className="eyebrow">היסטוריה</span><h2>חלוקות ממחזורים קודמים</h2></div><small>המערכת משתמשת בהיסטוריה כדי לצמצם חזרה על אותם הרכבים.</small></div>
        {!sessions.length ? <div className="empty">עדיין לא נשמרה חלוקת כוחות.</div> : (
          <div className="tb-history-table">
            <div className="tb-history-row head"><span>מחזור</span><span>תאריך</span><span>שחקנים</span><span>קבוצות</span><span>איזון</span><span>סטטוס</span></div>
            {sessions.map(session => (
              <div className="tb-history-row" key={session.id}>
                <span>{session.round_number || '—'}</span>
                <span>{new Intl.DateTimeFormat('he-IL').format(new Date(`${session.session_date}T12:00:00`))}</span>
                <span>{session.selected_count}</span>
                <span>{session.team_count || new Set(assignments.filter(a => a.session_id === session.id).map(a => a.team_color)).size || 4}</span>
                <span>{session.balance_score ? session.balance_score : '—'}</span>
                <span className="tb-history-actions"><span className="tb-history-locked">🔒 שמור • עריכה בארכיון</span></span>
              </div>
            ))}
          </div>
        )}
      </div>}

      {viewRatingPlayer && (
        <RatingEditor
          player={viewRatingPlayer}
          initialRating={ratings[viewRatingPlayer.id]}
          readOnly
          onClose={() => setViewRatingPlayer(null)}
        />
      )}
    </section>
  )
}
