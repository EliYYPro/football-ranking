import React, { useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams, Link } from 'react-router-dom'
import { supabase } from './supabase'
import { TEAM_COLORS, fullName } from './TeamBuilder'
import { isGuestPlayer } from './guestPlayers'

import {avatarFallback, loadPages} from './field'

const formatDate = (date) => {
  if (!date) return '—'
  try {
    return new Intl.DateTimeFormat('he-IL', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(`${date}T12:00:00`))
  } catch {
    return date
  }
}

function pairKey(a, b) {
  return [a, b].sort().join('|')
}

function buildAnalytics(sessions, assignments, players) {
  const playerMap = new Map(players.map(p => [p.id, p]))
  const sessionMap = new Map(sessions.map(s => [s.id, s]))
  const appearances = new Map()
  const colorCounts = new Map()
  const pairCounts = new Map()
  const pairLastRound = new Map()
  const sessionPlayerSets = new Map()

  assignments.forEach(row => {
    appearances.set(row.player_id, (appearances.get(row.player_id) || 0) + 1)
    if (!colorCounts.has(row.player_id)) colorCounts.set(row.player_id, new Map())
    const perColor = colorCounts.get(row.player_id)
    perColor.set(row.team_color, (perColor.get(row.team_color) || 0) + 1)

    const teamKey = `${row.session_id}:${row.team_color}`
    if (!sessionPlayerSets.has(teamKey)) sessionPlayerSets.set(teamKey, [])
    sessionPlayerSets.get(teamKey).push(row.player_id)
  })

  sessionPlayerSets.forEach((ids, teamKey) => {
    const sessionId = teamKey.split(':')[0]
    const roundNumber = Number(sessionMap.get(sessionId)?.round_number || 0)
    for (let i = 0; i < ids.length; i += 1) {
      for (let j = i + 1; j < ids.length; j += 1) {
        const key = pairKey(ids[i], ids[j])
        pairCounts.set(key, (pairCounts.get(key) || 0) + 1)
        pairLastRound.set(key, Math.max(pairLastRound.get(key) || 0, roundNumber))
      }
    }
  })

  const pairs = [...pairCounts.entries()].map(([key, count]) => {
    const [aId, bId] = key.split('|')
    return {
      key,
      aId,
      bId,
      a: playerMap.get(aId),
      b: playerMap.get(bId),
      count,
      lastRound: pairLastRound.get(key) || 0,
    }
  }).filter(pair => pair.a && pair.b).sort((a, b) => b.count - a.count || b.lastRound - a.lastRound)

  const playerStats = players.map(player => {
    const teammateRows = pairs
      .filter(pair => pair.aId === player.id || pair.bId === player.id)
      .map(pair => ({
        player: pair.aId === player.id ? pair.b : pair.a,
        count: pair.count,
        lastRound: pair.lastRound,
      }))
      .sort((a, b) => b.count - a.count || String(fullName(a.player)).localeCompare(fullName(b.player), 'he'))

    return {
      player,
      appearances: appearances.get(player.id) || 0,
      uniqueTeammates: teammateRows.length,
      teammates: teammateRows,
      colors: colorCounts.get(player.id) || new Map(),
    }
  }).sort((a, b) => b.appearances - a.appearances || String(fullName(a.player)).localeCompare(fullName(b.player), 'he'))

  return { pairs, playerStats, playerMap }
}

const emptyPlayers = []

export default function TeamAnalytics({
  players = emptyPlayers, playersLoading = false, publicView = false, personalOnly = false,
  adminId, adminRange, onPlayerChange, onRangeChange, onOpenPersonal,
}) {
  const navigate = useNavigate()
  const [publicPlayers, setPublicPlayers] = useState([])
  const [sessions, setSessions] = useState([])
  const [assignments, setAssignments] = useState([])
  const visiblePlayers = useMemo(()=>{
    const historical = new Set(assignments.map(a=>a.player_id))
    return (publicView ? publicPlayers : players).filter(p=>!isGuestPlayer(p) && (!p.deleted_at || historical.has(p.id)))
  },[publicView, publicPlayers, players, assignments])
  const [roundAppearances, setRoundAppearances] = useState({})
  const [redCardEntries, setRedCardEntries] = useState([])
  const [redCardsReady, setRedCardsReady] = useState(false)
  const [reading, setReading] = useState(true)
  const loading = reading || playersLoading
  const [error, setError] = useState('')
  const [params, setParams] = useSearchParams()
  const rawRange = publicView ? params.get('range') : adminRange
  const range = ['5','10'].includes(rawRange) ? rawRange : 'all'
  const requestedId = publicView ? params.get('playerId') : adminId
  const setRange = v => publicView ? setParams(prev=>{prev.set('range',v);return prev}, {replace:true}) : onRangeChange(v)
  const setSelectedPlayerId = v => publicView ? setParams(prev=>{prev.set('playerId',v);return prev}, {replace:true}) : onPlayerChange(v)
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    let cancelled = false
    async function load() {
      setReading(true)
      setError('')
      const [leaders, cards, archive, assignmentsRes] = await Promise.all([
        supabase.from('leaderboard').select('id, rounds_played'),
        loadPages(()=>supabase.from('results').select('player_id,round_id,red_card,round:rounds(round_number)')
          .eq('red_card',true).order('round_id').order('player_id')),
        publicView
          ? loadPages(()=>supabase.from('public_team_archive')
              .select('session_id,round_number,session_date,selected_count,team_color,team_position,player_id,player_name,player_photo_url,is_guest')
              .order('round_number', { ascending:false, nullsFirst:false }).order('session_date', { ascending:false })
              .order('session_id').order('player_id'))
          : loadPages(()=>supabase.from('training_sessions').select('id,round_number,session_date,selected_count')
              .eq('status','confirmed').order('round_number', { ascending:false, nullsFirst:false })
              .order('session_date', { ascending:false }).order('id')),
        publicView ? null : loadPages(()=>supabase.from('training_assignments')
          .select('session_id,player_id,team_color,team_position').order('session_id').order('player_id')),
      ])
      if (cancelled) return
      if (archive.error || assignmentsRes?.error) {
        setError('טעינת החלוקות נכשלה.')
        setReading(false)
        return
      }
      setRoundAppearances(Object.fromEntries((leaders.data || []).map(p => [p.id, Number(p.rounds_played || 0)])))
      setRedCardEntries((cards.data || []).filter(r=>r.red_card).map(r=>({
        player_id:r.player_id, round_number:Number(r.round?.round_number),
      })))
      setRedCardsReady(!cards.error)
      if (publicView) {
        const rows = archive.data || []
        setSessions([...new Map(rows.map(row => [row.session_id, {
          id:row.session_id, round_number:row.round_number, session_date:row.session_date, selected_count:row.selected_count,
        }])).values()])
        setAssignments(rows)
        setPublicPlayers([...new Map(rows.map(row => [row.player_id, {
          id:row.player_id, name:row.player_name, photo_url:row.player_photo_url, is_guest:row.is_guest || false, guest_level:null,
        }])).values()])
      } else {
        setSessions(archive.data || [])
        setAssignments(assignmentsRes.data || [])
      }
      setReading(false)
    }
    load()
    return () => { cancelled = true }
  }, [publicView, retry])

  const filteredSessions = useMemo(() => {
    if (range === '5') return sessions.slice(0, 5)
    if (range === '10') return sessions.slice(0, 10)
    return sessions
  }, [sessions, range])

  const filteredAssignments = useMemo(() => {
    const ids = new Set(filteredSessions.map(s => s.id))
    return assignments.filter(a => ids.has(a.session_id))
  }, [filteredSessions, assignments])

  const analytics = useMemo(
    () => buildAnalytics(filteredSessions, filteredAssignments, visiblePlayers),
    [filteredSessions, filteredAssignments, visiblePlayers]
  )

  // Resolve a default before rendering, so a valid first player never flashes an empty card.
  const selectedPlayerId = requestedId || (personalOnly && !loading && !error && analytics.playerStats[0]?.player.id) || ''
  useEffect(() => {
    if (personalOnly && !requestedId && selectedPlayerId) setSelectedPlayerId(selectedPlayerId)
  }, [requestedId, selectedPlayerId, personalOnly])

  const selectedStats = analytics.playerStats.find(x => x.player.id === selectedPlayerId) || null
  const averagePlayers = filteredSessions.length ? Math.round((analytics.playerStats.reduce((sum,p)=>sum+p.appearances,0) / filteredSessions.length) * 10) / 10 : 0
  const activePlayerCount = analytics.playerStats.filter(x => x.appearances > 0).length
  const topPairs = analytics.pairs.slice(0, 12)
  // Compare to all confirmed lineups, even when the view is filtered to five rounds.
  const firstPairs = useMemo(()=>{
    if (sessions.length<2 || !sessions[0].round_number) return []
    const all = range === 'all' ? analytics : buildAnalytics(sessions,assignments,visiblePlayers)
    return all.pairs.filter(p=>p.count===1 && p.lastRound===Number(sessions[0].round_number))
  },[sessions,assignments,visiblePlayers,range,analytics])
  const redCounts = useMemo(() => {
    const validRounds = new Set(filteredSessions.map(s => Number(s.round_number)))
    const counts = new Map()
    redCardEntries.forEach(row => {
      if (range !== 'all' && !validRounds.has(row.round_number)) return
      counts.set(row.player_id, (counts.get(row.player_id) || 0) + 1)
    })
    return counts
  }, [redCardEntries, filteredSessions, range])
  const redCardTotal = [...redCounts.values()].reduce((sum, n) => sum + n, 0)
  const redCardLeaders = visiblePlayers.filter(p => redCounts.has(p.id)).sort((a,b) => (redCounts.get(b.id) || 0) - (redCounts.get(a.id) || 0) || fullName(a).localeCompare(fullName(b),'he'))

  const colorTotals = useMemo(() => {
    const result = Object.fromEntries(TEAM_COLORS.map(t => [t.key, 0]))
    filteredAssignments.forEach(row => { result[row.team_color] = (result[row.team_color] || 0) + 1 })
    return result
  }, [filteredAssignments])

  const selectedSessions = useMemo(() => {
    if (!personalOnly || !selectedPlayerId) return []
    const rowsBySession = new Map()
    filteredAssignments.filter(a => a.player_id === selectedPlayerId).forEach(row => rowsBySession.set(row.session_id, row))
    return filteredSessions.filter(s => rowsBySession.has(s.id)).map(session => {
      const own = rowsBySession.get(session.id)
      const teammates = filteredAssignments
        .filter(a => a.session_id === session.id && a.team_color === own.team_color && a.player_id !== selectedPlayerId)
        .map(a => analytics.playerMap.get(a.player_id))
        .filter(Boolean)
      return { session, color: own.team_color, teammates }
    })
  }, [filteredSessions, filteredAssignments, selectedPlayerId, analytics.playerMap, personalOnly])

  return (
    <section className="analytics-page" aria-busy={loading}>
      <div className="section-title analytics-title">
        <div>
          <span className="eyebrow">{publicView ? 'הליגה • נתונים ציבוריים' : 'ADMIN • פרטי'}</span>
          <h1>{personalOnly ? 'ניתוח אישי' : 'נתונים וסטטיסטיקות'}</h1>
          <p>{personalOnly ? 'הופעות, חברים לקבוצה וצבעי חולצות לפי שחקן.' : 'צמדים, הופעות וכרטיסים אדומים בחלוקות שאושרו.'}</p>
        </div>
        <label className="analytics-range">
          <span>טווח</span>
          <select value={range} onChange={e => setRange(e.target.value)}>
            <option value="all">כל העונה</option>
            <option value="10">10 חלוקות אחרונות</option>
            <option value="5">5 חלוקות אחרונות</option>
          </select>
        </label>
      </div>

      {loading ? <div className="card analytics-loading" role="status">טוען נתונים…</div> :
        error ? <div className="notice error-box" role="alert">{error} <button onClick={()=>setRetry(n=>n+1)}>נסה שוב</button></div> : <>

      {!personalOnly && <div className="analytics-kpis">
        <div className="card analytics-kpi analytics-kpi-blue"><span className="analytics-kpi-icon" aria-hidden="true">⚽</span><span>חלוקות מאושרות</span><b>{filteredSessions.length}</b></div>
        <div className="card analytics-kpi analytics-kpi-green"><span className="analytics-kpi-icon" aria-hidden="true">👥</span><span>שחקנים ללא מזדמנים</span><b>{activePlayerCount}</b></div>
        <div className="card analytics-kpi analytics-kpi-purple"><span className="analytics-kpi-icon" aria-hidden="true">📊</span><span>ממוצע ללא מזדמנים</span><b>{averagePlayers}</b></div>
        <div className="card analytics-kpi analytics-kpi-amber"><span className="analytics-kpi-icon" aria-hidden="true">🤝</span><span>צמדים ששיחקו יחד</span><b>{analytics.pairs.length}</b></div>
      </div>}

      {firstPairs.length>0 && !personalOnly && <section className="card vra-debut">
        <span className="eyebrow">מחזור {sessions[0].round_number}</span>
        <h2>{firstPairs.length} צמדים חדשים</h2>
        <p>פעם ראשונה יחד לפי החלוקות שאושרו עד היום.</p>
        <details><summary>לכל הצמדים</summary>{firstPairs.map(p=><div key={p.key}>{fullName(p.a)} · {fullName(p.b)}</div>)}</details>
      </section>}
      {!personalOnly && <div className="analytics-grid analytics-pairs-single">
        <div className="card analytics-pairs-card">
          <div className="analytics-card-head">
            <div><span className="eyebrow">ציוותים</span><h2>מי שיחק הכי הרבה עם מי?</h2></div>
            <small>מבוסס רק על החלוקות שאושרו</small>
          </div>
          {!topPairs.length ? <div className="empty">עדיין אין מספיק היסטוריה.</div> : (
            <div className="analytics-pair-list">
              {topPairs.map((pair, index) => (
                <div className="analytics-pair-row" key={pair.key}>
                  <span className="analytics-pair-rank">{index + 1}</span>
                  <span className="analytics-pair-people">
                    <span className="analytics-person"><img src={pair.a.photo_url || avatarFallback(fullName(pair.a))} alt="" /><b>{fullName(pair.a)}</b></span>
                    <span className="pair-plus">+</span>
                    <span className="analytics-person"><img src={pair.b.photo_url || avatarFallback(fullName(pair.b))} alt="" /><b>{fullName(pair.b)}</b></span>
                  </span>
                  <span className="analytics-pair-count"><b>{pair.count}</b><small>פעמים יחד</small></span>
                </div>
              ))}
            </div>
          )}
        </div>

      {redCardsReady && <div className="card analytics-red-cards">
        <div className="analytics-card-head"><div><h2>🟥 כרטיסים אדומים</h2></div><b>{redCardTotal} בסך הכול בטווח שנבחר</b></div>
        {redCardLeaders.length === 0 ? <p className="analytics-no-red-cards">לא נרשמו כרטיסים אדומים בטווח הזה.</p> :
          <div className="analytics-red-card-rows">
            {redCardLeaders.map(player => <div className="analytics-red-card-row" key={player.id}>
              <span className="analytics-person"><img src={player.photo_url || avatarFallback(fullName(player))} alt="" /><b>{fullName(player)}</b></span>
              <strong>🟥 {redCounts.get(player.id)}</strong>
            </div>)}
          </div>}
      </div>}

      </div>}

      {personalOnly && <div className="card analytics-player-card">
        <div className="analytics-player-selector">
          <div><span className="eyebrow">שחקן</span><h2>ניתוח אישי</h2></div>
          <select value={selectedPlayerId} onChange={e => setSelectedPlayerId(e.target.value)}>
            {!selectedStats && <option value={selectedPlayerId}>אין נתונים לשחקן בטווח הזה</option>}
            {analytics.playerStats.map(stat => <option key={stat.player.id} value={stat.player.id}>{fullName(stat.player)}</option>)}
          </select>
        </div>

        {!selectedStats ? <div className="empty">אין שיבוצים לשחקן בטווח הזה. אפשר לבחור שחקן או טווח אחר.</div> : (
          <>
            <div className="analytics-player-summary">
              <div className="analytics-selected-player">
                <img src={selectedStats.player.photo_url || avatarFallback(fullName(selectedStats.player))} alt="" />
                <div><h3>{fullName(selectedStats.player)}</h3><span>{selectedStats.appearances} שיבוצים בטווח שנבחר</span>{redCardsReady && <span className="analytics-player-red-cards">🟥 {redCounts.get(selectedStats.player.id) || 0} כרטיסים אדומים בטווח הנבחר</span>}</div>
              </div>
              {publicView && roundAppearances[selectedPlayerId] != null && <Link className="vra-link" to={"/player/"+selectedPlayerId}>לכרטיס השחקן ולתוצאות ←</Link>}
              <div className="analytics-mini-kpis">
                <div><b>{roundAppearances[selectedStats.player.id] ?? '—'}</b><span>תוצאות בכל העונה</span></div>
                <div><b>{selectedStats.uniqueTeammates}</b><span>חברים שונים לקבוצה</span></div>
                <div><b>{selectedStats.teammates[0]?.count || 0}</b><span>מקסימום עם אותו שחקן</span></div>
                <div><b>{selectedSessions.length}</b><span>חלוקות בטווח</span></div>
              </div>
            </div>

            <div className="analytics-player-columns">
              <div>
                <h3>שחקנים ששיחקו איתו הכי הרבה</h3>
                <div className="analytics-teammates">
                  {!selectedStats.teammates.length ? <div className="empty compact">אין עדיין נתונים.</div> : selectedStats.teammates.slice(0, 12).map((row, index) => (
                    <div key={row.player.id}>
                      <span>{index + 1}</span>
                      <span className="analytics-person"><img src={row.player.photo_url || avatarFallback(fullName(row.player))} alt="" /><b>{fullName(row.player)}</b></span>
                      <strong>{row.count}</strong>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <h3>חלוקה לפי צבע חולצה</h3>
                <div className="analytics-colors">
                  {TEAM_COLORS.map(team => (
                    <div className={`analytics-color team-${team.key}`} key={team.key}>
                      <span>{team.name}</span>
                      <b>{selectedStats.colors.get(team.key) || 0}</b>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="analytics-player-history">
              <h3>מחזורים אחרונים של השחקן</h3>
              {!selectedSessions.length ? <div className="empty compact">אין מחזורים בטווח שנבחר.</div> : selectedSessions.map(row => {
                const team = TEAM_COLORS.find(t => t.key === row.color)
                return (
                  <div className="analytics-player-history-row" key={row.session.id}>
                    <span><b>מחזור {row.session.round_number || '—'}</b><small>{formatDate(row.session.session_date)}</small></span>
                    <span className={`analytics-history-color team-${row.color}`}>{team?.name || row.color}</span>
                    <span className="analytics-history-teammates">{row.teammates.map(fullName).join(', ') || '—'}</span>
                  </div>
                )
              })}
            </div>
          </>
        )}
      </div>}

      {!personalOnly && <div className="card analytics-participation-card">
          <div className="analytics-card-head"><div><span className="eyebrow">נוכחות</span><h2>השתתפות במחזורים</h2></div><small>לחיצה על שחקן פותחת את הניתוח האישי שלו</small></div>
          <div className="analytics-participation-list">
            {analytics.playerStats.map(stat => (
              <button type="button" className={selectedPlayerId === stat.player.id ? 'selected' : ''} key={stat.player.id} onClick={() => {
                if (onOpenPersonal) onOpenPersonal(stat.player.id)
                else navigate('/personal-analysis?playerId=' + encodeURIComponent(stat.player.id)+'&range='+range)
              }}>
                <span className="analytics-person"><img src={stat.player.photo_url || avatarFallback(fullName(stat.player))} alt="" /><b>{fullName(stat.player)}</b></span>
                <span><b>{stat.appearances}</b><small>הופעות</small>{redCardsReady && redCounts.get(stat.player.id) > 0 && <small className="red-card-small">🟥 {redCounts.get(stat.player.id)}</small>}</span>
              </button>
            ))}
          </div>
        </div>}

      {!personalOnly && <div className="card analytics-color-usage">
        <div className="analytics-card-head"><div><span className="eyebrow">כללי</span><h2>שימוש בצבעי הקבוצות</h2></div></div>
        <div className="analytics-colors analytics-colors-wide">
          {TEAM_COLORS.map(team => (
            <div className={`analytics-color team-${team.key}`} key={team.key}>
              <span>{team.name}</span>
              <b>{colorTotals[team.key] || 0}</b>
              <small>שיבוצי שחקנים</small>
            </div>
          ))}
        </div>
      </div>}
      </>}
    </section>
  )
}
