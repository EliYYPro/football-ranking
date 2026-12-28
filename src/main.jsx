import React, { useEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Routes, Route, Link, NavLink, useNavigate, useParams, useSearchParams, useLocation } from 'react-router-dom'
import { supabase } from './supabase'
import TeamBuilder, { RatingEditor, TeamHistoryPanel, TEAM_COLORS, overallRating, ratingLevelClass, hasTeamDraft, CoachAvatar, GuestAvatar } from './TeamBuilder'
import TeamAnalytics from './TeamAnalytics'
import {PlayerBin, RemovalDialog} from './PlayerRemoval'
import { isGuestPlayer, isLeaguePlayer, guestLevel, guestDisplayName, guestBadge } from './guestPlayers'
import { readDraft as readSavedDraft, saveDraft, clearDraft, formatDraftTime } from './adminDrafts'
import './styles.css'
import './premium-v2.css'

import './field.css'
import './opening-draw.css'
import { LeagueLeaders, Portrait } from './LeagueLeaders'
import { Icon, Kit } from './FieldKit'
import { avatarFallback, buildRankMap, rankPlayers, rankChanges, today, loadPages } from './field'

const formatDate = (date) => {
  if (!date) return ''
  try {
    return new Intl.DateTimeFormat('he-IL', { day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(`${date}T12:00:00`))
  } catch {
    return date
  }
}

const FOOTER_TEXT = 'טבלת ליגת ותיקי רמת אפעל • עונת 2026/27 • מאמן: דניאל לשר'

const splitPlayerName = (player = {}) => {
  if (player.first_name || player.last_name) {
    return { first: player.first_name || '', last: player.last_name || '' }
  }
  const parts = String(player.name || '').trim().split(/\s+/).filter(Boolean)
  return { first: parts[0] || '', last: parts.slice(1).join(' ') }
}

const joinPlayerName = (first, last) => [first?.trim(), last?.trim()].filter(Boolean).join(' ')

const isCoach = (p) => String(p?.name || '').trim().replace(/\s+/g, ' ') === 'דניאל לשר'
const coachLast = (a,b) => Number(isCoach(a)) - Number(isCoach(b))
function TrendArrow({ trend }) {
  if (!trend) return null
  const up = trend.from > trend.to
  return <span dir="ltr" className={'trend-arrow ' + (up ? 'up' : 'down')} title={trend.label}>
    {up ? '▲' : '▼'}{Math.abs(trend.from - trend.to)}
  </span>
}

async function loadStandings() {
  const [leaders, wins] = await Promise.all([
    supabase.from('leaderboard').select('*'),
    loadPages(() => supabase.from('results').select('player_id,round_id,round:rounds(round_number)')
      .eq('won', true).order('round_id').order('player_id')),
  ])
  const players = (leaders.data || []).filter(p => !isCoach(p) && !isGuestPlayer(p))
  return {
    data: rankPlayers(players, wins.data || []),
    wins: wins.data,
    error: leaders.error,
    warning: wins.error ? 'מועד הניצחון האחרון לא זמין. בשוויון מלא הסדר זמנית לפי שם.' : '',
  }
}

function LeagueLogo({ markOnly = false }) {
  return (
    <span className={`league-logo ${markOnly ? 'mark-only' : ''}`}>
      <span className="league-crest" aria-hidden="true">
        <span className="crest-stars">★ ★ ★</span>
        <span className="crest-ring">VRA</span>
        <span className="crest-year">26/27</span>
      </span>
      {!markOnly && (
        <span className="league-wordmark">
          <b>ותיקי רמת אפעל</b>
          <small>VETERANS FOOTBALL LEAGUE</small>
        </span>
      )}
    </span>
  )
}

function Shell({ children }) {
  const {pathname} = useLocation()
  React.useLayoutEffect(()=>{ if (pathname!=='/') window.scrollTo({top:0,behavior:'instant'}) },[pathname])
  const routes = [['/', 'cal', 'מחזור'], ['/archive','story','ארכיון'], ['/statistics','table','נתונים'], ['/personal-analysis','award','אישי'], ['/admin','admin','ניהול']]
  return <div className="app-shell vra">
    <header className="vra-head">
      <Link className="vra-mark" to="/"><span>VRA</span><div>ותיקי רמת אפעל<small>ליגת הכדורגל　·　עונת 2026/27</small></div></Link>
      <nav className="vra-nav" aria-label="ניווט ראשי">{routes.map(([to,icon,title])=>
        <NavLink end key={to} to={to}><Icon name={icon}/>{title}</NavLink>)}</nav>
      <Link className="vra-season" to="/archive?view=teams">חיפוש חולצה <Icon name="arrow" size={16}/></Link>
    </header>
    {children}
    <footer>{FOOTER_TEXT}</footer>
  </div>
}

function PhotoLightbox({ url, alt = '', onClose }) {
  useEffect(() => {
    if (!url) return
    const onKey = event => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [url, onClose])
  if (!url) return null
  return (
    <div className="photo-lightbox" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <button type="button" className="photo-lightbox-close" onClick={onClose}>✕</button>
      <img src={url} alt={alt} />
    </div>
  )
}

function PublicArchive() {
  const [params, updateParams] = useSearchParams()
  const [findPlayer, setFindPlayer] = useState('')
  const mode = ['teams','stats'].includes(params.get('view')) ? params.get('view') : 'photos'
  const setMode = view => updateParams({view}, {replace:true})
  const [rounds, setRounds] = useState([])
  const [sessions, setSessions] = useState([])
  const [assignments, setAssignments] = useState([])
  const [lightbox, setLightbox] = useState(null)
  const [canEditTeams, setCanEditTeams] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    async function load() {
      setLoading(true)
      const [roundsRes, teamArchiveRes] = await Promise.all([
        supabase.from('rounds').select('*').order('round_number', { ascending: false }),
        loadPages(() => supabase.from('public_team_archive').select('session_id,round_number,session_date,selected_count,team_color,team_position,player_id,player_name,player_photo_url,is_guest').order('round_number', { ascending: false, nullsFirst: false }).order('session_date', { ascending: false }).order('session_id').order('player_id')),
      ])
      const err = roundsRes.error || teamArchiveRes.error
      if (err) setError(err.message || 'שגיאה בטעינת הארכיון')
      setRounds(roundsRes.data || [])
      const archiveRows = teamArchiveRes.data || []
      const sessionMap = new Map()
      archiveRows.forEach(row => {
        if (!sessionMap.has(row.session_id)) {
          sessionMap.set(row.session_id, {
            id: row.session_id,
            round_number: row.round_number,
            session_date: row.session_date,
            selected_count: row.selected_count,
          })
        }
      })
      setSessions([...sessionMap.values()])
      setAssignments(archiveRows.map(row => ({
        session_id: row.session_id,
        player_id: row.player_id,
        team_color: row.team_color,
        team_position: row.team_position,
        player: { id: row.player_id, name: row.player_name, photo_url: row.player_photo_url, is_guest: row.is_guest || false, guest_level: null },
      })))
      setLoading(false)
    }
    load()
  }, [])

  useEffect(() => {
    let cancelled = false
    async function checkTeamEditRights() {
      const { data: auth } = await supabase.auth.getSession()
      if (!auth?.session) return
      const { data, error } = await supabase.rpc('is_admin')
      if (!cancelled && !error) setCanEditTeams(data === true)
    }
    checkTeamEditRights()
    return () => { cancelled = true }
  }, [])

  function downloadTeamsImage(session, rows) {
    const colors = TEAM_COLORS.filter(t => rows.some(r => r.team_color === t.key))
    const namesByColor = colors.map(t => ({ name: t.name, players: rows.filter(r => r.team_color === t.key).sort((a,b) => (a.team_position || 0) - (b.team_position || 0)).map(r => isGuestPlayer(r.player) ? 'שחקן מזדמן' : r.player?.name || 'שחקן') }))
    const canvas = document.createElement('canvas')
    const width = 1080
    const columns = 2, gap = 24, cardWidth = 496, cardTop = 170
    const maxRows = Math.max(1, ...namesByColor.map(t => t.players.length))
    const cardHeight = 95 + maxRows * 48
    canvas.width = width
    canvas.height = 205 + Math.ceil(colors.length / columns) * (cardHeight + gap)
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.fillStyle = '#061727'; ctx.fillRect(0,0,canvas.width,canvas.height)
    ctx.direction = 'rtl'
    ctx.textAlign = 'right'
    ctx.fillStyle = '#ffffff'; ctx.font = 'bold 42px Arial'
    ctx.fillText('ותיקי רמת אפעל | חלוקת קבוצות',1020,67)
    ctx.fillStyle = '#8cc7f2'; ctx.font = '26px Arial'
    ctx.fillText('מחזור ' + (session.round_number || '') + ' • ' + formatDate(session.session_date),1020,114)
    const fills = { pink:'#fa419f',blue:'#1288d0',cyan:'#59d8ec',white:'#ecf3f8',yellow:'#f9d748',green:'#3dc780' }
    namesByColor.forEach((team,i) => {
      const x = i % 2 === 0 ? 560 : 24
      const y = cardTop + Math.floor(i/2) * (cardHeight + gap)
      ctx.fillStyle = '#10283b';ctx.fillRect(x,y,cardWidth,cardHeight)
      ctx.fillStyle = fills[colors[i].key] || '#ffffff';ctx.fillRect(x,y,cardWidth,58)
      ctx.fillStyle = '#101c2b';ctx.font = 'bold 27px Arial';ctx.fillText(team.name,x+cardWidth-20,y+38)
      ctx.fillStyle = '#ffffff';ctx.font = '22px Arial'
      team.players.forEach((name,j) => ctx.fillText(name,x+cardWidth-20,y+102+j*48))
    })
    const link = document.createElement('a')
    link.download = 'ramat-efaal-teams-round-' + (session.round_number || 'latest') + '.png'
    link.href = canvas.toDataURL('image/png')
    link.click()
  }

  return (
    <Shell>
      <main className="page public-archive">
        <div className="archive-page-head">
          <div><span className="eyebrow">ארכיון הליגה</span><h1>מחזורים קודמים</h1><p>תמונות הניצחון וחלוקות הקבוצות לפי מחזורים קודמים</p></div>
          <div className="archive-tabs">
            <button type="button" className={mode === 'photos' ? 'active' : ''} onClick={() => setMode('photos')}>📸 היסטוריית תמונות ניצחון</button>
            <button type="button" className={mode === 'teams' ? 'active' : ''} onClick={() => setMode('teams')}>⚽ היסטוריית חלוקה לקבוצות</button>
            <button type="button" className={mode === 'stats' ? 'active' : ''} onClick={() => setMode('stats')}>📊 סטטיסטיקות שחקנים</button>
          </div>
        </div>

        {error && <div className="notice error-box">{error}</div>}
        {loading ? <div className="empty card">טוען ארכיון…</div> : mode === 'stats' ? (() => {
          const teamGroups = new Map()
          const counts = new Map()
          const teammateSets = new Map()
          assignments.filter(row => !isGuestPlayer(row.player)).forEach(row => {
            counts.set(row.player_id, (counts.get(row.player_id) || 0) + 1)
            const key = row.session_id + ':' + row.team_color
            if (!teamGroups.has(key)) teamGroups.set(key, [])
            teamGroups.get(key).push(row.player_id)
          })
          teamGroups.forEach(ids => ids.forEach(id => {
            if (!teammateSets.has(id)) teammateSets.set(id, new Set())
            ids.forEach(other => { if (other !== id) teammateSets.get(id).add(other) })
          }))
          const names = new Map(assignments.map(row => [row.player_id, row.player?.name || 'שחקן']))
          return <div className="card tb-public-stats"><h2>סטטיסטיקות חלוקת קבוצות</h2><p>הנתונים מחושבים מהחלוקות המאושרות שפורסמו בארכיון. גלויים לכל המבקרים.</p><div className="tb-public-stats-head"><b>שחקן</b><b>אימונים</b><b>חברים שונים לקבוצה</b></div>{[...counts.keys()].sort((a,b) => counts.get(b)-counts.get(a)).map(id => <div className="tb-public-stats-row" key={id}><span>{names.get(id)}</span><b>{counts.get(id)}</b><b>{teammateSets.get(id)?.size || 0}</b></div>)}</div>
        })() : mode === 'photos' ? (
          <div className="archive-photo-grid">
            {rounds.filter(r => r.winner_photo_url).length === 0 ? <div className="empty card">עדיין אין תמונות ניצחון בארכיון.</div> : rounds.filter(r => r.winner_photo_url).map(round => (
              <button type="button" className="archive-photo-card card" key={round.id} onClick={() => setLightbox({ url: round.winner_photo_url, alt: `זוכי מחזור ${round.round_number}` })}>
                <span className="archive-round-tag">מחזור {round.round_number}</span>
                <img src={round.winner_photo_url} alt={`זוכי מחזור ${round.round_number}`} style={{objectPosition: `center ${round.winner_photo_position ?? 16}%`}} />
                <span><b>{round.winner_caption === 'תיקו בין הקבוצות ללא אלופי מחזור' ? 'תיקו בין הקבוצות' : 'תמונת הזוכים'}</b><small>{formatDate(round.round_date)}</small></span>
              </button>
            ))}
          </div>
        ) : (
          <div className="public-team-history">
            {!!sessions.length && <div className="vra-finder vra-box">
              <div className="vra-title"><h2>מה צבע החולצה שלי?</h2><span>מחזור {sessions[0].round_number}</span></div>
              <label className="vra-search"><Icon name="search"/><input type="search" aria-label="חיפוש בחלוקה האחרונה" placeholder="חיפוש שם בחלוקה האחרונה" value={findPlayer} onChange={e=>setFindPlayer(e.target.value)}/></label>
              {findPlayer.trim() && (()=>{
                const matches = assignments.filter(a=>a.session_id===sessions[0].id && guestDisplayName(a.player).toLowerCase().includes(findPlayer.trim().toLowerCase()))
                return <div className="vra-hits" role="status">{matches.length ? matches.map(a=><div key={a.player_id}><i className={'vra-'+a.team_color}/>{guestDisplayName(a.player)} · <b>{TEAM_COLORS.find(t=>t.key===a.team_color)?.name}</b></div>) : 'אין התאמה בחלוקה האחרונה'}</div>
              })()}
            </div>}
            {sessions.length === 0 ? <div className="empty card">עדיין אין חלוקות קבוצות מאושרות.</div> : sessions.map(session => {
              const rows = assignments.filter(a => a.session_id === session.id)
              return (
                <article className="card public-team-session" key={session.id}>
                  <div className="public-team-session-head">
                    <div><span className="eyebrow">מחזור {session.round_number || '—'}</span><h2>{formatDate(session.session_date)}</h2></div>
                    <span>{session.selected_count} שחקנים</span>
                  </div>
                  {canEditTeams && <Link className="secondary tb-share-teams" to={`/admin?editTeamSession=${encodeURIComponent(session.id)}`}>✎ ערוך חלוקת כוחות</Link>}
                  <button type="button" className="secondary tb-share-teams" onClick={() => downloadTeamsImage(session, rows)}>הורד תמונת קבוצות</button>
                  <button type="button" className="secondary tb-share-teams" onClick={() => {
                    const text = 'חלוקת קבוצות – מחזור ' + (session.round_number || '') + '\\n' + TEAM_COLORS.filter(team => rows.some(r => r.team_color === team.key)).map(team => team.name + ': ' + rows.filter(r => r.team_color === team.key).map(r => isGuestPlayer(r.player) ? 'שחקן מזדמן' : r.player?.name || 'שחקן').join(', ')).join('\\n')
                    window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank', 'noopener,noreferrer')
                  }}>שיתוף החלוקה בוואטסאפ</button><div className="public-team-grid">
                    {TEAM_COLORS.filter(team => rows.some(r => r.team_color === team.key)).map(team => (
                      <div className={`public-team-card team-${team.key}`} key={team.key}>
                        <div className="public-team-card-head">{team.name}</div>
                        {rows.filter(r => r.team_color === team.key).sort((a,b) => (a.team_position || 0) - (b.team_position || 0)).map(row => (
                          <div className="public-team-player" key={row.player_id}>
                            <img src={row.player?.photo_url || avatarFallback(row.player?.name)} alt="" />
                            <span>{guestDisplayName(row.player) || 'שחקן'}</span>
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </main>
      <PhotoLightbox url={lightbox?.url} alt={lightbox?.alt} onClose={() => setLightbox(null)} />
    </Shell>
  )
}

function usePublicHomeData() {
  const [leaderboard, setLeaderboard] = useState([])
  const [lineup, setLineup] = useState([])
  const [latestRound, setLatestRound] = useState(null)
  const [recentRounds, setRecentRounds] = useState([])
  const [trendMap, setTrendMap] = useState({})
  const [latestRoundResults, setLatestRoundResults] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  async function load() {
    setLoading(true)
    setError('')

    const [leadersRes, roundsRes, lineups] = await Promise.all([
      loadStandings(),
      supabase.from('rounds').select('*').order('round_number', { ascending: false }).limit(6),
      supabase.from('public_team_archive').select('session_id,round_number,session_date,team_color,selected_count')
        .order('round_number',{ascending:false,nullsFirst:false}).order('session_date',{ascending:false}).limit(64),
    ])

    const teamRows = lineups.data || []
    setLineup(teamRows.filter(r => r.session_id === teamRows[0]?.session_id))
    if (lineups.error) setError('לא ניתן לטעון חלוקות כרגע.')
    const baseError = leadersRes.error || roundsRes.error
    if (baseError) {
      setError(baseError.message || 'שגיאה בטעינת הנתונים')
      setLeaderboard([])
      setRecentRounds([])
      setLatestRound(null)
      setLatestRoundResults([])
      setTrendMap({})
      setLoading(false)
      return
    }

    if (leadersRes.warning) setError(leadersRes.warning)
    const leaders = leadersRes.data
    const rounds = roundsRes.data || []
    const latest = rounds[0] || null
    let nextTrendMap = {}

    if (latest) {
      const { data: latestResults, error: resultsError } = await supabase
        .from('results')
        .select('player_id, points, won')
        .eq('round_id', latest.id)

      if (resultsError) {
        setLatestRoundResults([])
        setError(resultsError.message || 'שגיאה בחישוב שינויי הדירוג')
      } else {
        setLatestRoundResults(latestResults || [])
        if (rounds.length > 1 && leadersRes.wins) {
          nextTrendMap = rankChanges(leaders, leadersRes.wins, latest.id, latestResults || [])
        }
      }
    }

    if (!latest) setLatestRoundResults([])
    setLeaderboard(leaders)
    setRecentRounds(rounds)
    setLatestRound(latest)
    setTrendMap(nextTrendMap)
    setLoading(false)
  }

  useEffect(() => { load() }, [])
  return { lineup, leaderboard, latestRound, latestRoundResults, recentRounds, trendMap, loading, error, reload: load }
}

function PublicStatistics() {
  return <Shell><main className="page"><TeamAnalytics publicView /></main></Shell>
}

function PublicPersonalAnalysis() {
  return <Shell><main className="page"><TeamAnalytics publicView personalOnly /></main></Shell>
}

function Home() {
  const { lineup, leaderboard, latestRound: last, latestRoundResults: results, recentRounds, trendMap, loading, error, reload } = usePublicHomeData()
  const [photo, setPhoto] = useState(null)
  const [query, setQuery] = useState('')
  const [copy, setCopy] = useState('')
  const location = useLocation()
  const restored = React.useRef(false)
  React.useLayoutEffect(()=>{
    if (loading || restored.current) return
    restored.current = true
    try {
      const prev = JSON.parse(sessionStorage.getItem('vra-table') || 'null')
      if (prev && (location.state?.restore || prev.key === location.key)) {
        setQuery(prev.q)
        requestAnimationFrame(()=>window.scrollTo({top:prev.y,behavior:'instant'}))
      } else window.scrollTo({top:0,behavior:'instant'})
    } catch { window.scrollTo({top:0,behavior:'instant'}) }
  },[loading,location])
  const ranks = buildRankMap(leaderboard)
  const featuredIds = new Set(leaderboard.slice(0,5).map(p=>p.id))
  const shown = leaderboard.filter(p=>p.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))
  const current = lineup[0]
  const live = Number(current?.round_number) > Number(last?.round_number || 0)
  const number = live ? current.round_number : last?.round_number
  const date = live ? current.session_date : last?.round_date
  const winners = results.filter(r=>r.won)
  const names = winners.map(r=>leaderboard.find(p=>p.id===r.player_id)?.name).filter(Boolean)
  const scores = Array.from(new Set(winners.map(r=>Number(r.points))))
  const draw = !winners.length && last?.winner_caption?.includes('תיקו')
  const milestones = leaderboard.filter(p=>results.some(r=>r.player_id===p.id) && p.rounds_played>0 && p.rounds_played%10===0)
  const recap = ['ותיקי רמת אפעל · מחזור '+last?.round_number+' · '+formatDate(last?.round_date),
    draw ? 'תיקו' : 'המנצחים · '+names.join(', '), scores.length===1 ? scores[0]+' נק׳ לכל מנצח' : '',
    milestones.map(p=>p.name+' · '+p.rounds_played+' מחזורים עם תוצאה').join('\n')].filter(Boolean).join('\n')
  function remember(){
    try {sessionStorage.setItem('vra-table', JSON.stringify({key:location.key, q:query, y:window.scrollY}))} catch {}
  }
  const goTable = ()=>document.getElementById('league-standings')?.scrollIntoView({block:'start'})
  return <Shell><main className="vra-home">
    {error && <div className="notice error-box" role="alert">{error} <button onClick={reload}>נסה שוב</button></div>}
    {loading ? <div className="empty">טוען את המחזור…</div> : <>
    <div className="vra-side">
      <section className="vra-hero">
        <Kit num={number || 'V'}/>
        <div className="vra-kicker"><i/>{live ? 'החלוקה אושרה במגרש' : last ? 'סיכום המחזור' : 'עונת 2026/27'}</div>
        <h1>{number ? <>מחזור <b>{number}</b></> : 'הליגה שלנו'}</h1>
        <div className="vra-date">{date ? new Intl.DateTimeFormat('he-IL',{weekday:'long',day:'numeric',month:'long'}).format(new Date(date+'T12:00:00')) : 'ותיקי רמת אפעל'}</div>
        <div className="vra-meta">{live ? current.selected_count+' שחקנים · '+new Set(lineup.map(r=>r.team_color)).size+' קבוצות' :
          draw ? 'תיקו בין הקבוצות' : winners.length ? winners.length+' מנצחים'+(scores.length===1 ? '　·　'+scores[0]+' נק׳ לכל מנצח' : '') : leaderboard.length+' שחקנים בטבלה'}</div>
        <div className="vra-actions">
          {live && <Link className="vra-cta" to="/archive?view=teams">לקבוצות במגרש <Icon name="arrow"/></Link>}
          <button className={live?'':'vra-cta'} onClick={goTable}>לטבלת הליגה <Icon name="table" size={18}/></button>
          {!live && <Link to="/archive?view=teams">לקבוצות</Link>}
        </div>
      </section>
      {last && <section className="vra-box vra-summary">
        <div className="vra-title"><h2>{draw?'תיקו במחזור '+last.round_number:'מנצחי מחזור '+last.round_number}</h2>
          <Link to="/archive">לארכיון <Icon name="arrow" size={16}/></Link></div>
        {last.winner_photo_url && <button className="vra-photo" onClick={()=>setPhoto(last)}><img src={last.winner_photo_url} style={{objectPosition:'center '+(last.winner_photo_position??16)+'%'}} alt="הגדלת תמונת המחזור"/></button>}
        {names.length>0 && <div className="vra-winners">{names.map((name,i)=><span key={i}>{name}</span>)}</div>}
        {!names.length && !draw && <p>אין שמות להצגה במחזור הזה.</p>}
        {milestones.length>0 && <div className="vra-achieve"><Icon name="award"/><div>{milestones.map(p=><div key={p.id}>{p.name} · {p.rounds_played} מחזורים עם תוצאה</div>)}</div></div>}
        {(names.length>0 || draw) && <button className="vra-copy" onClick={async()=>{try{await navigator.clipboard.writeText(recap);setCopy('done')}catch{setCopy('manual')}}}>{copy==='done'?'הסיכום הועתק ✓':'העתקת סיכום לקבוצה'}</button>}
        {copy==='manual' && <textarea readOnly value={recap} aria-label="סיכום להעתקה" onFocus={e=>e.target.select()}/>}
      </section>}
    </div>
    <section className="vra-box vra-standings" id="league-standings">
      <div className="vra-title"><h2>טבלת הליגה</h2><Link to="/statistics">לכל הנתונים <Icon name="arrow" size={16}/></Link></div>
      <LeagueLeaders players={leaderboard} ranks={ranks} changes={trendMap} onOpen={remember}/>
      <label className="vra-search"><Icon name="search"/><input type="search" placeholder="חיפוש שחקן בטבלה" aria-label="חיפוש שחקן בטבלה" value={query} onChange={e=>setQuery(e.target.value)}/></label>
      <div className="vra-row vra-label"><span>מקום</span><span>שחקן</span><span>מגמה</span><span>ניצ׳</span><span>נק׳</span></div>
      {shown.map(p=><Link key={p.id} className={"vra-row"+(featuredIds.has(p.id)?" vra-feature-row":"")} aria-label={p.name+', מקום '+ranks[p.id]+', '+p.total_points+' נקודות, '+p.total_wins+' ניצחונות'+(trendMap[p.id] ? ', '+trendMap[p.id].label : '')} to={'/player/'+p.id} state={{from:'/',restore:true}} onClick={remember}>
        <b className={ranks[p.id]<=3?'vra-top':''}>{ranks[p.id]}</b>
        <span><Portrait player={p}/>{p.name}</span>
        <span><TrendArrow trend={trendMap[p.id]}/></span><span>{p.total_wins}</span><strong>{p.total_points}</strong>
      </Link>)}
      {!shown.length && <div className="empty">{query?'אין שחקן מתאים לחיפוש':'אין עדיין שחקנים בטבלה'}</div>}
      <small>בשוויון נקודות מוביל מי שניצח יותר פעמים. אם גם מספר הניצחונות שווה, מוביל מי שניצח לאחרונה. בשוויון מלא הסדר לפי שם. החצים מראים בכמה מקומות כל שחקן עלה או ירד במחזור האחרון.</small>
    </section>
    {recentRounds.some(r=>r.winner_photo_url) && <section className="vra-box vra-gallery"><div className="vra-title"><h2>רגעים מהעונה</h2><Link to="/archive">לכל התמונות ←</Link></div>
      <div>{recentRounds.filter(r=>r.winner_photo_url).map(r=><button key={r.id} onClick={()=>setPhoto(r)}><img loading="lazy" src={r.winner_photo_url} alt=""/>מחזור {r.round_number}</button>)}</div></section>}
    </>}
  </main><PhotoLightbox url={photo?.winner_photo_url} alt="תמונת המחזור" onClose={()=>setPhoto(null)}/></Shell>
}

function Player() {
  const { id } = useParams()
  const location = useLocation()
  const [player, setPlayer] = useState(null)
  const [history, setHistory] = useState([])
  const [place, setPlace] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  React.useLayoutEffect(() => {
    if (loading) return
    const frame = requestAnimationFrame(()=>window.scrollTo({top:0,behavior:'instant'}))
    return ()=>cancelAnimationFrame(frame)
  },[id,loading])

  useEffect(() => {
    async function load() {
      setLoading(true)
      const [leadersRes, resultsRes] = await Promise.all([
        loadStandings(),
        supabase
          .from('results')
          .select('id, points, won, opponent_team, round:rounds(id, round_number, round_date)')
          .eq('player_id', id),
      ])

      if (leadersRes.error || resultsRes.error) {
        setError(leadersRes.error?.message || resultsRes.error?.message || 'שגיאה בטעינת השחקן')
      }

      if (!leadersRes.error && !resultsRes.error) setError(leadersRes.warning)
      const leaders = leadersRes.data
      const found = leaders.find(x => x.id === id)
      setPlayer(found || null)
      const ranks = buildRankMap(leaders)
      setPlace(found ? ranks[id] : null)
      setHistory((resultsRes.data || []).sort((a, b) => (b.round?.round_number || 0) - (a.round?.round_number || 0)))
      setLoading(false)
    }
    load()
  }, [id])

  if (loading) return <Shell><main className="page"><div className="empty">טוען…</div></main></Shell>

  return (
    <Shell>
      <main className="page narrow">
        <Link className="back" to={location.state?.from || "/"} state={{restore:location.state?.restore}}>→ חזרה לטבלה</Link>
        {error && <div className="notice error-box">{error}</div>}
        {!player ? (
          <div className="empty card">השחקן לא נמצא.</div>
        ) : (
          <>
            <section className="profile card">
              <img className="profile-img" src={player.photo_url || avatarFallback(player.name)} alt={player.name} onError={e=>{const fallback=avatarFallback(player.name); if(e.currentTarget.getAttribute("src")!==fallback) e.currentTarget.src=fallback}} />
              <h1>{player.name}</h1>
              <Link className="vra-link" to={'/personal-analysis?playerId='+encodeURIComponent(id)}>לניתוח האישי ולחברים לקבוצה ←</Link>
              <div className="place">מקום {place} {place === 1 ? '👑' : ''}</div>
              <div className="stats">
                <div><b>{player.total_points}</b><span>נקודות</span></div>
                <div><b>{player.total_wins}</b><span>ניצחונות</span></div>
                <div><b>{player.rounds_played}</b><span>מחזורים</span></div>
              </div>
            </section>

            <section className="card history-card">
              <h2>היסטוריית מחזורים</h2>
              <div className="history">
                {history.length === 0 ? <div className="empty">עדיין אין תוצאות לשחקן הזה.</div> : history.map(r => (
                  <div key={r.id}>
                    <span>
                      <b>מחזור {r.round?.round_number}</b>
                    </span>
                    <span className={r.won ? 'win-badge' : 'muted-badge'}>{r.won ? 'ניצחון' : '—'}</span>
                    <b>{r.points} נק׳</b>
                    <small>{formatDate(r.round?.round_date)}</small>
                  </div>
                ))}
              </div>
            </section>
          </>
        )}
      </main>
    </Shell>
  )
}

function Login({ onLogin }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setMsg('')
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    setBusy(false)
    if (error) setMsg('פרטי ההתחברות אינם נכונים.')
    else onLogin()
  }

  return (
    <div className="login-wrap">
      <form className="card login" onSubmit={submit}>
        <div className="login-icon">🔐</div>
        <h1>כניסת מנהל</h1>
        <p>הכניסה מיועדת למנהל המערכת בלבד.</p>
        <input type="email" placeholder="אימייל" value={email} onChange={e => setEmail(e.target.value)} required />
        <input type="password" placeholder="סיסמה" value={password} onChange={e => setPassword(e.target.value)} required />
        <button disabled={busy}>{busy ? 'מתחבר…' : 'כניסה'}</button>
        {msg && <p className="error">{msg}</p>}
        <Link to="/">חזרה לטבלה</Link>
      </form>
    </div>
  )
}

function Admin() {
  const [session, setSession] = useState(null)
  const [ready, setReady] = useState(false)
  const [access, setAccess] = useState(null)

  useEffect(() => {
    let active = true
    let receivedEvent = false
    const acceptSession = next => {
      setSession(next)
      setReady(true)
      if (!next) setAccess(null)
    }
    supabase.auth.getSession().then(({ data }) => {
      if (active && !receivedEvent) acceptSession(data.session)
    })
    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      receivedEvent = true
      acceptSession(nextSession)
    })
    return () => { active = false; listener.subscription.unsubscribe() }
  }, [])

  useEffect(() => {
    if (!session) return
    let cancelled = false
    // Recheck on refresh without tearing down the same user's open form.
    supabase.rpc('is_admin').then(({ data, error }) => {
      if (!cancelled) setAccess({userId:session.user.id, allowed:!error && data === true})
    })
    return () => { cancelled = true }
  }, [session])

  if (!ready || (session && access?.userId !== session.user.id)) return <div className="center-screen">טוען…</div>
  if (!session) return <Login onLogin={() => supabase.auth.getSession().then(({ data }) => setSession(data.session))} />
  if (!access.allowed) {
    return (
      <div className="center-screen">
        <div className="card denied">
          <h2>אין הרשאת Admin</h2>
          <p>המשתמש מחובר, אבל אינו מופיע ברשימת מנהלי המערכת.</p>
          <button onClick={async () => { await supabase.auth.signOut(); location.href = '/' }}>יציאה</button>
        </div>
      </div>
    )
  }

  return <AdminPanel key={session.user.id} />
}

const ROUND_DRAFT_KEY = 'football-round-draft-v1'
const readRoundDraft = () => readSavedDraft(ROUND_DRAFT_KEY)
function AdminPanel() {
  const navigate = useNavigate()
  const [initialRoundDraft] = useState(() => {
    const draft = readRoundDraft()
    // Previously edited historical rounds may only be reopened through the archive.
    return draft?.editingRoundId ? null : draft
  })
  const [teamAtRisk, setTeamAtRisk] = useState(false)
  const [draftFailed, setDraftFailed] = useState(false)
  const [needsPhoto, setNeedsPhoto] = useState(!!initialRoundDraft?.hasPhoto)
  const [allocation, setAllocation] = useState(null)
  const [manualWinners, setManualWinners] = useState(false)
  const [roster, setRoster] = useState([])
  const [roundDraftActive, setRoundDraftActive] = useState(Boolean(initialRoundDraft))
  const [roundDraftSavedAt, setRoundDraftSavedAt] = useState(initialRoundDraft?.updatedAt || null)
  const [editVersion, setEditVersion] = useState(null)
  const [historyReady, setHistoryReady] = useState(false)
  const [editingRoundId, setEditingRoundId] = useState(initialRoundDraft?.editingRoundId || null)
  const [adminParams,setAdminParams] = useSearchParams()
  const [teamEditSessionId, setTeamEditSessionId] = useState(() => adminParams.get('editTeamSession'))
  const [tab, setTab] = useState(() => { if (teamEditSessionId) return 'teams'; try { return sessionStorage.getItem('football-admin-tab') || 'teams' } catch { return 'teams' } })
  useEffect(() => { try { sessionStorage.setItem('football-admin-tab', tab) } catch {} }, [tab])
  const [players, setPlayers] = useState([])
  const [rounds, setRounds] = useState([])
  const [results, setResults] = useState([])
  const [loading, setLoading] = useState(true)
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)

  const nextRound = useMemo(() => (rounds.length ? Math.max(...rounds.map(r => r.round_number)) + 1 : 1), [rounds])
  const [roundNumber, setRoundNumber] = useState(initialRoundDraft?.roundNumber ?? 1)
  const [roundDate, setRoundDate] = useState(initialRoundDraft?.roundDate || today())
  const [wins, setWins] = useState(initialRoundDraft?.wins || {})
  const [attended, setAttended] = useState(initialRoundDraft?.attended || {})
  const [roundPoints, setRoundPoints] = useState(initialRoundDraft?.roundPoints ?? null)
  const [isDraw, setIsDraw] = useState(initialRoundDraft?.isDraw || false)
  const [winnerFile, setWinnerFile] = useState(null)
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState('')
  const [winnerPhotoPosition, setWinnerPhotoPosition] = useState(initialRoundDraft?.winnerPhotoPosition ?? 16)
  const [photoFocusReady, setPhotoFocusReady] = useState(false)
  const [redCards, setRedCards] = useState(initialRoundDraft?.redCards || {})
  const [redCardFeatureReady, setRedCardFeatureReady] = useState(false)
  const [adminPhotoLightbox, setAdminPhotoLightbox] = useState(null)
  const [allocationIds, setAllocationIds] = useState(null)
  const [allocationLoading, setAllocationLoading] = useState(false)
  const [allocationError, setAllocationError] = useState('')

  const [newFirstName, setNewFirstName] = useState('')
  const [newLastName, setNewLastName] = useState('')
  const [newPhoto, setNewPhoto] = useState(null)

  const [editingPlayerId, setEditingPlayerId] = useState(null)
  const [editFirstName, setEditFirstName] = useState('')
  const [editLastName, setEditLastName] = useState('')
  const [editPhoto, setEditPhoto] = useState(null)
  const [editGuestLevel, setEditGuestLevel] = useState('')
  const [ratings, setRatings] = useState({})
  const guestSchemaReady = players.some(player => Object.prototype.hasOwnProperty.call(player, 'is_guest'))
  const [ratingPlayer, setRatingPlayer] = useState(null)
  const [historyMode, setHistoryMode] = useState('photos')
  function finishLineup(number) {
    if (roundDraftActive && Number(roundNumber)!==Number(number)) {
      setStatus('יש טיוטה למחזור אחר. בדוק אותה לפני מעבר לתוצאה החדשה.')
    } else if (number >= nextRound && !editingRoundId) {
      setRoundNumber(number)
      setStatus('')
    }
    changeTab('round')
  }
  const [analysisRange, setAnalysisRange] = useState('all')
  const [personalPlayerId, setPersonalPlayerId] = useState(null)

  useEffect(() => {
    let cancelled = false
    Promise.all([
      supabase.from('results').select('red_card').limit(1),
      supabase.from('rounds').select('winner_photo_position').limit(1),
    ]).then(([redRes, focusRes]) => {
      if (cancelled) return
      setRedCardFeatureReady(!redRes.error)
      setPhotoFocusReady(!focusRes.error)
    })
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    if (!winnerFile) { setPhotoPreviewUrl(''); return }
    const previewUrl = URL.createObjectURL(winnerFile)
    setPhotoPreviewUrl(previewUrl)
    return () => URL.revokeObjectURL(previewUrl)
  }, [winnerFile])

  async function savePhotoFocus() {
    const existing = rounds.find(r => Number(r.round_number) === Number(roundNumber))
    if (!existing?.winner_photo_url || !photoFocusReady) return
    if (existing.id !== editingRoundId || editVersion !== existing.revision) {
      setStatus('יש לפתוח מחדש את המחזור מההיסטוריה לפני עדכון התמונה.')
      return
    }
    setBusy(true)
    const { data, error } = await supabase.from('rounds')
      .update({winner_photo_position: Number(winnerPhotoPosition), revision:existing.revision+1})
      .eq('id', existing.id).eq('revision',existing.revision).select('id,revision').maybeSingle()
    if (error || !data) setStatus('שגיאה בשמירת מיקום התמונה. רענן ופתח את המחזור מחדש.')
    else {
      setEditVersion(data.revision)
      setRounds(prev => prev.map(r => r.id === existing.id ? {...r, winner_photo_position: Number(winnerPhotoPosition),revision:data.revision} : r))
      setStatus('מיקום התמונה נשמר במחזור ' + roundNumber + ' ✓')
    }
    setBusy(false)
  }

  async function loadData() {
    setLoading(true)
    const [pRes, rRes, resRes, ratingsRes] = await Promise.all([
      supabase.from('players').select('*').order('name'),
      supabase.from('rounds').select('*').order('round_number', { ascending: false }),
      loadPages(()=>supabase.from('results').select('*, player:players(id,name,photo_url), round:rounds(id,round_number,round_date)').order('created_at', { ascending: false }).order('id')),
      supabase.from('player_ratings').select('*'),
    ])

    setHistoryReady(!pRes.error && !rRes.error && !resRes.error)
    const err = pRes.error || rRes.error || resRes.error || ratingsRes.error
    if (err) setStatus(`שגיאה: ${err.message}`)
    setPlayers([...(pRes.data || [])].sort((a,b) => coachLast(a,b) || String(a.name).localeCompare(String(b.name),'he')))
    setRounds(rRes.data || [])
    setResults(resRes.data || [])
    setRatings(Object.fromEntries((ratingsRes.data || []).map(r => [r.player_id, r])))
    setLoading(false)
  }

  useEffect(() => { loadData() }, [])
  useEffect(() => {
    if (loading || editingRoundId) return
    if (Number(roundNumber) < nextRound) {
      if (roundDraftActive && initialRoundDraft) {
        setStatus('המחזור שבטיוטה כבר נשמר. לבטיחות, התוצאה השמורה נעולה עד לפתיחה דרך ההיסטוריה.')
        return
      }
      // A locally restored draft must not unlock a round already saved.
      clearDraft(ROUND_DRAFT_KEY)
      setRoundDraftActive(false); setNeedsPhoto(false); setDraftFailed(false)
      setRoundDraftSavedAt(null)
      setRoundNumber(nextRound)
      setRoundDate(today())
      setWins({}); setAttended({}); setRedCards({})
      setRoundPoints(null); setIsDraw(false); setWinnerFile(null)
      setWinnerPhotoPosition(16)
    }
  }, [loading, nextRound, roundNumber, editingRoundId])

  useEffect(() => {
    if (!roundDraftActive && !editingRoundId && !loading && Number(roundNumber) < nextRound) {
      setRoundNumber(nextRound)
    }
  }, [nextRound, roundDraftActive, editingRoundId, loading, roundNumber])

  useEffect(() => {
    if (!roundDraftActive) return
    const updatedAt = Date.now()
    const ok = saveDraft(ROUND_DRAFT_KEY, { hasPhoto: Boolean(winnerFile || needsPhoto), roundNumber, roundDate, wins, attended, roundPoints, isDraw, redCards, winnerPhotoPosition, editingRoundId })
    setDraftFailed(!ok)
    setRoundDraftSavedAt(ok ? updatedAt : null)
  }, [winnerFile, needsPhoto, roundDraftActive, roundNumber, roundDate, wins, attended, roundPoints, isDraw, redCards, winnerPhotoPosition, editingRoundId])

  function startRoundDraft() { if (!roundDraftActive) setRoundDraftActive(true) }
  function clearRoundDraft() {
    clearDraft(ROUND_DRAFT_KEY)
    setRoundDraftActive(false); setNeedsPhoto(false); setDraftFailed(false)
    setRoundDraftSavedAt(null)
  }
  function switchRoundNumber(next) {
    if (editingRoundId) {
      setStatus('בעריכת מחזור שמור אי אפשר לשנות את מספר המחזור. חזור לארכיון או בחר מחזור חדש.')
      return
    }
    const number = Math.max(nextRound, Number(next) || nextRound)
    if (number === Number(roundNumber)) return
    if (roundDraftActive && !window.confirm('מעבר למחזור אחר יאפס את בחירת המשתתפים והמנצחים בטיוטה. להמשיך?')) return
    setRoundNumber(number)
    setEditingRoundId(null)
    setWins({}); setAttended({}); setRedCards({}); setRoundPoints(null); setIsDraw(false); setWinnerFile(null)
    setWinnerPhotoPosition(rounds.find(r => Number(r.round_number) === number)?.winner_photo_position ?? 16)
    setRoundDraftActive(false); setNeedsPhoto(false); setDraftFailed(false)
    clearDraft(ROUND_DRAFT_KEY)
  }
  function discardRoundDraft() {
    clearRoundDraft()
    setEditingRoundId(null)
    setRoundNumber(nextRound)
    setRoundDate(today())
    setWins({}); setAttended({}); setRedCards({}); setRoundPoints(null); setIsDraw(false); setWinnerFile(null)
    setWinnerPhotoPosition(16)
    setStatus('טיוטת המחזור נמחקה. אפשר להתחיל מחזור חדש.')
  }

  const [removal, setRemoval] = useState(null)
  const [rosterNotice, setRosterNotice] = useState('')
  useEffect(()=>{
    if (!rosterNotice) return
    const timer = setTimeout(()=>setRosterNotice(''),4000)
    return ()=>clearTimeout(timer)
  },[rosterNotice])

  function applyRosterChange(updated) {
    setPlayers(list => list.map(p => p.id===updated.id ? updated : p))
    if (updated.deleted_at && personalPlayerId === updated.id) setPersonalPlayerId(null)
    setStatus('')
    setRemoval(null)
    setRosterNotice(updated.name + (updated.deleted_at ? ' הועבר לשחקנים שנמחקו' : ' שוחזר בהצלחה'))
  }
  const deletedPlayers = players.filter(p=>p.deleted_at).sort((a,b)=>Date.parse(b.deleted_at)-Date.parse(a.deleted_at))
  const managedPlayers = players.filter(p=>!p.deleted_at).sort((a,b) => {
    const tier = p => isGuestPlayer(p) ? 2 : isCoach(p) ? 1 : 0
    return tier(a) - tier(b) ||
      (isGuestPlayer(a) && isGuestPlayer(b) ? guestLevel(a) - guestLevel(b) : 0) ||
      String(a.name || '').localeCompare(String(b.name || ''), 'he')
  })
  const activePlayers = players.filter(p => isLeaguePlayer(p) && !isCoach(p))
  useEffect(() => {
    let cancelled = false
    async function getAttendance() {
      setAllocationLoading(true); setRoster([]); setManualWinners(false); setAllocation(null); setAllocationIds(null); setAllocationError('')
      const { data: session, error } = await supabase.from('training_sessions').select('id, session_date,revision').eq('round_number', Number(roundNumber)).eq('status', 'confirmed').maybeSingle()
      if (cancelled) return
      if (error) { setAllocationError('לא ניתן לבדוק את חלוקת הכוחות: ' + error.message); setAllocationLoading(false); return }
      if (!session) { setAllocationLoading(false); return }
      // In a new, unsaved round, use the date of the approved team allocation.
      // Never overwrite a manually edited date or an existing round draft.
      if (!roundDraftActive && !editingRoundId && session.session_date) setRoundDate(session.session_date)
      const response = await supabase.from('training_assignments').select('player_id,team_color').eq('session_id', session.id)
      if (cancelled) return
      if (response.error) setAllocationError('לא ניתן לטעון משתתפים: ' + response.error.message)
      else { setAllocation(session); setRoster(response.data || []); setAllocationIds([...new Set((response.data || []).map(row => row.player_id))]) }
      setAllocationLoading(false)
    }
    if (tab === 'round' && Number(roundNumber) > 0) getAttendance()
    return () => { cancelled = true }
  }, [roundNumber, tab, editingRoundId])
  const roundParticipants = allocationIds === null ? activePlayers.filter(p => attended[p.id] || wins[p.id]) : activePlayers.filter(p => allocationIds.includes(p.id))

  async function uploadImage(bucket, file, prefix) {
    if (!file) return ''
    const safeExt = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '')
    const path = `${prefix}/${crypto.randomUUID()}.${safeExt}`
    const { error } = await supabase.storage.from(bucket).upload(path, file, { upsert: false })
    if (error) throw error
    return supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl
  }

  function toggleWinner(playerId) {
    startRoundDraft()
    setWins(prev => ({ ...prev, [playerId]: !prev[playerId] }))
    setAttended(prev => ({ ...prev, [playerId]: true }))
  }
  function toggleAttendance(playerId) {
    startRoundDraft()
    setAttended(prev => ({ ...prev, [playerId]: !prev[playerId] }))
    if (attended[playerId]) setWins(prev => ({ ...prev, [playerId]: false }))
  }

  function toggleRedCard(playerId) {
    startRoundDraft()
    setRedCards(prev => ({ ...prev, [playerId]: !prev[playerId] }))
  }

  function toggleRoundPoints(value) {
    startRoundDraft()
    setRoundPoints(prev => prev === value ? null : value)
  }

  async function saveRound() {
    if (busy) return
    setBusy(true)
    setStatus('')
    try {
      const number = Number(roundNumber)
      if (!number || number < 1) throw new Error('מספר המחזור אינו תקין.')
      if (!editingRoundId && number < nextRound) {
        throw new Error(`מחזור ${number} כבר נשמר. לעריכת מחזורים קודמים יש להיכנס לארכיון בלבד.`)
      }

      if (!historyReady || loading) throw new Error('טעינת נתוני הליגה לא הושלמה. רענן את המסך לפני שמירה.')
      if (allocationError || allocationLoading) throw new Error('נדרש רענון של החלוקה.')
      if (needsPhoto && !winnerFile) throw new Error('יש לבחור את תמונת המחזור מחדש או להסיר אותה מהטיוטה.')
      const participantIds = allocationIds && new Set(allocationIds)
      const attendancePlayers = activePlayers.filter(p => participantIds ? participantIds.has(p.id) : Boolean(attended[p.id] || wins[p.id]))
      const winnerPlayers = isDraw ? [] : attendancePlayers.filter(p => Boolean(wins[p.id]))
      if (!redCardFeatureReady || !photoFocusReady) throw new Error('יש לעדכן את בסיס הנתונים לפני שמירת כרטיסים אדומים.')
      if (!attendancePlayers.length) throw new Error(participantIds ? 'לא נמצאו שחקנים בחלוקת הכוחות המאושרת של המחזור.' : 'בחר לפחות שחקן אחד שהשתתף במחזור.')
      if (!isDraw && activePlayers.some(p => wins[p.id] && !attendancePlayers.some(a => a.id === p.id))) throw new Error('סומנו מנצחים שאינם רשומים כמשתתפים בחלוקת הכוחות. בטל את הסימון שלהם.')
      if (!isDraw && !winnerPlayers.length) throw new Error('בחר מנצחים או סמן תיקו ללא אלופי מחזור.')
      if (winnerPlayers.length > 0 && !roundPoints) {
        throw new Error('בחר כמה נקודות לתת לכל המנצחים: 1, 2 או 3.')
      }

      const { data: existingRound, error: findErr } = await supabase
        .from('rounds')
        .select('*')
        .eq('round_number', number)
        .maybeSingle()
      if (findErr) throw findErr
      if (editingRoundId) {
        if (!existingRound || existingRound.id !== editingRoundId) {
          throw new Error('ניתן לערוך מחזור שמור רק באמצעות פתיחתו מהארכיון.')
        }
      } else if (existingRound) {
        throw new Error(`מחזור ${number} כבר שמור. פתח אותו מהארכיון כדי לערוך את התוצאות.`)
      }

      if (editingRoundId && existingRound.revision !== editVersion) {
        throw new Error('התוצאה השתנתה. פתח אותה מחדש מההיסטוריה.')
      }
      const omitted = editingRoundId ? activePlayers.filter(p=>
        results.some(r=>r.round_id===editingRoundId && r.player_id===p.id) &&
        !attendancePlayers.some(a=>a.id===p.id)
      ) : []
      const summary = [`מחזור ${number} · ${formatDate(roundDate)} · ${attendancePlayers.length} שחקני ליגה`,
        isDraw ? 'תיקו ללא ניקוד' : `${roundPoints} נק׳ לכל מנצח · ${winnerPlayers.map(p=>p.name).join(', ')}`,
        'כרטיסים אדומים · ' + attendancePlayers.filter(p=>redCards[p.id]).length,
        ...(omitted.length ? ['שימו לב, התוצאה הקודמת תוסר עבור '+omitted.map(p=>p.name).join(', ')] : []),
        editingRoundId ? 'לשמור את תיקון התוצאות?' : 'לפרסם את התוצאה?'].join('\n')
      if (!window.confirm(summary)) return
      let winnerPhotoUrl = existingRound?.winner_photo_url || null
      if (winnerFile) winnerPhotoUrl = await uploadImage('weekly-winners', winnerFile, `round-${number}`)

      const roundPayload = {
        round_number: number,
        round_date: roundDate,
        winner_caption: isDraw ? 'תיקו בין הקבוצות ללא אלופי מחזור' : null,
        winner_photo_url: winnerPhotoUrl,
        ...(photoFocusReady ? {winner_photo_position: Number(winnerPhotoPosition)} : {}),
      }

      const winnerIds = new Set(winnerPlayers.map(p => p.id))
      const rows = attendancePlayers.map(p => ({
        player_id: p.id,
        points: winnerIds.has(p.id) ? Number(roundPoints) : 0,
        won: winnerIds.has(p.id),
        opponent_team: null,
        ...(redCardFeatureReady ? {red_card: Boolean(redCards[p.id])} : {}),
      }))

      const {data, error} = await supabase.rpc('vra_save_round', {
        fixture: roundPayload, entries: rows, editing: editingRoundId,
        expected: editingRoundId ? editVersion : 0, allocation_id: allocation?.id || null,
        allocation_revision: allocation?.revision ?? 0
      })
      if (error || !data?.id) throw new Error(error?.message || 'לא התקבל אישור לשמירת התוצאה.')
      clearRoundDraft()
      setEditingRoundId(null)
      setStatus(`מחזור ${number} נשמר בהצלחה ✓`)
      setWins({})
      setAttended({})
      setRedCards({})
      setRoundPoints(null)
      setIsDraw(false)
      setWinnerFile(null)
      await loadData()
      window.scrollTo({top:0,behavior:'instant'})
    } catch (err) {
      setStatus(`שגיאה: ${err.message}`)
      window.scrollTo({top:0,behavior:'instant'})
    } finally {
      setBusy(false)
    }
  }

  async function loadRoundForEditing(round) {
    if (roundDraftActive && !window.confirm('יש טיוטת מחזור שלא נשמרה. לטעון מחזור אחר ולדרוס את הטיוטה?')) return
    startRoundDraft()
    setEditVersion(round.revision)
    setEditingRoundId(round.id)
    setTab('round')
    setRoundNumber(round.round_number)
    setRoundDate(round.round_date)
    setWinnerFile(null); setNeedsPhoto(false)
    setWinnerPhotoPosition(round.winner_photo_position ?? 16)
    setIsDraw(round.winner_caption === 'תיקו בין הקבוצות ללא אלופי מחזור')

    const allRoundResults = results.filter(r => r.round_id === round.id)
    setAttended(Object.fromEntries(allRoundResults.map(r => [r.player_id, true])))
    setRedCards(Object.fromEntries(allRoundResults.filter(r => r.red_card).map(r => [r.player_id, true])))
    const roundResults = allRoundResults.filter(r => r.won)
    const winMap = {}
    roundResults.forEach(r => { winMap[r.player_id] = true })
    setWins(winMap)

    const pointValues = [...new Set(roundResults.map(r => Number(r.points)).filter(Boolean))]
    setRoundPoints(pointValues.length === 1 ? pointValues[0] : null)
    if (pointValues.length > 1) {
      setStatus('למחזור הזה נשמרו בעבר ערכי ניקוד שונים. בחר ניקוד אחיד חדש לפני השמירה.')
    }
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  async function addPlayer(e) {
    e.preventDefault()
    if (!newFirstName.trim()) return
    setBusy(true)
    setStatus('')
    try {
      const photoUrl = newPhoto ? await uploadImage('player-photos', newPhoto, 'players') : null
      const fullName = joinPlayerName(newFirstName, newLastName)
      const { error } = await supabase.from('players').insert({
        first_name: newFirstName.trim(),
        last_name: newLastName.trim() || null,
        name: fullName,
        team_name: null,
        photo_url: photoUrl,
        is_active: true,
      })
      if (error) throw error
      setNewFirstName('')
      setNewLastName('')
      setNewPhoto(null)
      setStatus('השחקן נוסף בהצלחה ✅')
      await loadData()
    } catch (err) {
      setStatus(`שגיאה: ${err.message}`)
    } finally {
      setBusy(false)
    }
  }

  function startEditPlayer(player) {
    const parts = splitPlayerName(player)
    setEditingPlayerId(player.id)
    setEditFirstName(parts.first)
    setEditLastName(parts.last)
    setEditPhoto(null)
    setEditGuestLevel(isGuestPlayer(player) ? String(guestLevel(player)) : '')
    setStatus('')
  }

  function cancelEditPlayer() {
    setEditingPlayerId(null)
    setEditFirstName('')
    setEditLastName('')
    setEditPhoto(null)
    setEditGuestLevel('')
  }

  async function savePlayerEdit(player) {
    if (!editFirstName.trim()) {
      setStatus('שגיאה: שם פרטי לא יכול להיות ריק.')
      return
    }

    setBusy(true)
    setStatus('')
    try {
      let photoUrl = player.photo_url || null
      if (editPhoto) photoUrl = await uploadImage('player-photos', editPhoto, 'players')
      const isGuest = editGuestLevel !== ''
      if (isGuest && !guestSchemaReady) throw new Error('יש להפעיל תחילה את הגדרת השחקנים המזדמנים במסד הנתונים.')
      if (isGuest && !isGuestPlayer(player)) {
        const { count, error: resultsError } = await supabase.from('results')
          .select('id', {count:'exact',head:true}).eq('player_id',player.id)
        if (resultsError) throw resultsError
        if (count > 0) throw new Error('לשחקן הזה כבר יש תוצאות ליגה. ניתן להגדיר כמזדמן רק שחקן ללא תוצאות, כדי לא לשנות את ההיסטוריה.')
      }
      const fullName = isGuest ? 'שחקן מזדמן' : joinPlayerName(editFirstName, editLastName)
      const payload = {
        first_name: isGuest ? 'שחקן' : editFirstName.trim(),
        last_name: isGuest ? 'מזדמן' : editLastName.trim() || null,
        name: fullName,
        team_name: null,
        photo_url: photoUrl,
      }
      if (guestSchemaReady) {
        payload.is_guest = isGuest
        payload.guest_level = isGuest ? Number(editGuestLevel) : null
        payload.is_active = isGuest ? false : isGuestPlayer(player) ? true : player.is_active
      }
      const { error } = await supabase.from('players').update(payload).eq('id', player.id).is('deleted_at',null).select('id').single()

      if (error) throw error

      setStatus('פרטי השחקן עודכנו בהצלחה ✅')
      cancelEditPlayer()
      await loadData()
    } catch (err) {
      setStatus(`שגיאה: ${err.message}`)
    } finally {
      setBusy(false)
    }
  }

  async function togglePlayer(player) {
    setBusy(true)
    const { error } = await supabase.from('players').update({ is_active: !player.is_active }).eq('id', player.id).is('deleted_at',null).select('id').single()
    setBusy(false)
    setStatus(error ? `שגיאה: ${error.message}` : (player.is_active ? 'השחקן הוסר מהטבלה הציבורית.' : 'השחקן הוחזר לטבלה ✅'))
    if (!error) loadData()
  }

  function changeTab(nextTab) {
    if (nextTab === tab) return
    if (tab==='teams' && nextTab!=='teams' && teamAtRisk && !window.confirm('הטיוטה לא נשמרה. מעבר מסך יאבד את השינויים. להמשיך?')) return
    if (nextTab === 'teams' && tab !== 'teams') setTeamEditSessionId(null)
    if (tab === 'teams' && nextTab !== 'teams' && !teamAtRisk && hasTeamDraft() && !window.confirm('יש חלוקת כוחות באמצע עריכה. האם אתה בטוח שברצונך לעזוב את המסך? הטיוטה נשמרת ותוכל לחזור אליה.')) return
    if (tab === 'teams' && nextTab !== 'teams' && !teamAtRisk && hasTeamDraft()) {
      try { sessionStorage.setItem('football-resume-team-draft', 'yes') } catch {}
    }
    if (adminParams.has('editTeamSession')) setAdminParams({}, {replace:true})
    setTab(nextTab)
    window.scrollTo({top:0,behavior:'instant'})
  }

  function editSavedTeamAllocation(sessionId) {
    // The editor itself verifies whether opening this round would overwrite a local draft.
    setTeamEditSessionId(sessionId)
    setTab('teams')
  }

  async function logout() {
    if (tab === 'teams' && teamAtRisk && !window.confirm('הטיוטה לא נשמרה. לצאת בכל זאת?')) return
    if (tab === 'teams' && hasTeamDraft() && !window.confirm('יש חלוקת כוחות באמצע עריכה. האם אתה בטוח שברצונך לצאת?')) return
    await supabase.auth.signOut()
    navigate('/')
  }

  return (
    <div className="admin-layout admin-theme">
      <aside className="admin-navigation">
        <div className="admin-nav-heading">
          <Link to="/" className="brand" aria-label="חזרה לאתר הליגה"><LeagueLogo /></Link>
          <span className="admin-mode-label">מצב ניהול <span>ADMIN</span></span>
        </div>
        <nav className="admin-nav-tabs" aria-label="ניווט בממשק הניהול">
          <button type="button" className={tab === 'round' ? 'active' : ''} aria-current={tab === 'round' ? 'page' : undefined} onClick={() => changeTab('round')}>🏆 עדכון מחזור</button>
          <button type="button" className={tab === 'players' ? 'active' : ''} aria-current={tab === 'players' ? 'page' : undefined} onClick={() => changeTab('players')}>👥 ניהול שחקנים</button>
          <button type="button" className={tab === 'teams' ? 'active' : ''} aria-current={tab === 'teams' ? 'page' : undefined} onClick={() => changeTab('teams')}>⚖️ חלוקת כוחות</button>
          <button type="button" className={tab === 'analytics' ? 'active' : ''} aria-current={tab === 'analytics' ? 'page' : undefined} onClick={() => changeTab('analytics')}>📊 נתונים וסטטיסטיקות</button>
          <button type="button" className={tab === 'personal' ? 'active' : ''} aria-current={tab === 'personal' ? 'page' : undefined} onClick={() => changeTab('personal')}>👤 ניתוח אישי</button>
          <button type="button" className={tab === 'history' ? 'active' : ''} aria-current={tab === 'history' ? 'page' : undefined} onClick={() => changeTab('history')}>🕘 היסטוריה</button>
        </nav>
        <div className="admin-nav-utilities">
          <button type="button" className="admin-home-button" onClick={() => { if (tab === 'teams' && teamAtRisk && !window.confirm('הטיוטה לא נשמרה. לצאת בכל זאת?')) return; if (tab !== 'teams' || !hasTeamDraft() || window.confirm('יש חלוקת כוחות באמצע עריכה. האם לעזוב את המסך?')) navigate('/') }}>⌂ חזרה לאתר</button>
          <button type="button" className="admin-logout-button" onClick={logout}>↪ יציאה</button>
        </div>
      </aside>

      <main className="admin-main">
        {status && <div className={`status ${status.startsWith('שגיאה') ? 'status-error' : ''}`}>{status}</div>}

        {tab === 'round' && (
          <section>
            <div className="section-title">
              <div><span className="eyebrow">ADMIN</span><h1>עדכון תוצאות מחזור</h1>{editingRoundId && <p className="admin-round-lock-note">🔒 עריכת מחזור שמור מהארכיון • מספר המחזור נעול</p>}</div>
              <div className="round-fields">
                <label className="round-stepper-field">מספר מחזור<div className="tb-round-stepper" role="group" aria-label="בחירת מחזור"><button type="button" aria-label="מחזור קודם" disabled={loading || Boolean(editingRoundId) || Number(roundNumber) <= nextRound} onClick={() => switchRoundNumber((Number(roundNumber) || nextRound) - 1)}>‹</button><span aria-live="polite">{roundNumber}</span><button type="button" aria-label="מחזור הבא" disabled={loading || Boolean(editingRoundId)} onClick={() => switchRoundNumber((Number(roundNumber) || nextRound) + 1)}>›</button></div></label>
                <label>תאריך<input type="date" value={roundDate} onChange={e => { startRoundDraft(); setRoundDate(e.target.value) }} /></label>
              </div>
            </div>

            <div className="round-new-actions"><button type="button" className="secondary" onClick={() => { if (roundDraftActive && !window.confirm('להתחיל מחזור חדש? הטיוטה הנוכחית שלא נשמרה תימחק.')) return; discardRoundDraft(); setStatus('מחזור חדש מוכן לעדכון.') }}>＋ מחזור חדש ({nextRound})</button>{editingRoundId && <span>עורך מחזור קודם – ניתן לחזור למחזור הבא בלחיצה על ״מחזור חדש״</span>}</div>
            {roundDraftActive && <div className="round-draft-banner" role="status"><span>{draftFailed ? 'הטיוטה לא נשמרה במכשיר. השאר את המסך פתוח.' : editingRoundId ? 'עריכת מחזור מהארכיון · אין לשחזר עריכה לאחר רענון' : 'טיוטת מחזור '+roundNumber+' במכשיר · '+formatDraftTime(roundDraftSavedAt)}{winnerFile && ' · לאחר רענון יש לבחור תמונה מחדש.'}</span><button type="button" onClick={() => { if (window.confirm("למחוק את הטיוטה ולהתחיל מחדש?")) discardRoundDraft() }}>מחק טיוטה</button></div>}
            {needsPhoto && !winnerFile && <div role="alert" className="notice">יש לבחור את התמונה מחדש. <button type="button" onClick={()=>setNeedsPhoto(false)}>המשך ללא תמונה חדשה</button></div>}
            {allocationLoading ? <div className="card empty">טוען משתתפים מחלוקת הכוחות…</div> : allocationError ? <div className="notice error-box">{allocationError}</div> : allocationIds !== null ? <div className="card round-roster-notice">✓ רשימת המשתתפים נלקחת אוטומטית מחלוקת הכוחות המאושרת של מחזור {roundNumber}: <b>{roundParticipants.length} שחקנים</b>. אין צורך לסמן נוכחות שוב.</div> : <div className="card score-list winner-select-list">
              <div className="winner-list-intro">
                <div><span className="eyebrow">נוכחות (ללא חלוקה שמורה)</span><h2>מי השתתף במחזור?</h2><p>מסמנים את כל המשתתפים, גם אם המחזור הסתיים בתיקו. שחקן שהשתתף ללא ניצחון מקבל 0 נקודות.</p></div>
                <span className="winner-count">סומנו {activePlayers.filter(p => attended[p.id]).length} משתתפים</span>
              </div>
              {loading ? <div className="empty">טוען שחקנים…</div> : activePlayers.map(p => (
                <button type="button" className={`winner-row ${attended[p.id] ? 'selected' : ''}`} key={p.id} aria-pressed={Boolean(attended[p.id])} onClick={() => toggleAttendance(p.id)}>
                  <span className="player admin-player"><img src={p.photo_url || avatarFallback(p.name)} alt="" /><b>{p.name}</b></span>
                  <span className="winner-check" aria-hidden="true">{attended[p.id] ? '✓' : ''}</span>
                  <span className="winner-label">{attended[p.id] ? 'השתתף' : 'סמן השתתפות'}</span>
                </button>
              ))}
            </div>}

            <div className="card score-list winner-select-list">
              <div className="winner-list-intro">
                <div>
                  <span className="eyebrow">שלב 1</span>
                  <h2>מי ניצח במחזור?</h2>
                </div>
                <span className="winner-count">נבחרו {Object.values(wins).filter(Boolean).length} מנצחים</span>
              </div>
              {allocation && !isDraw && <div className="vra-pick"><strong>בחירה לפי צבע חולצה</strong>
                <div>{TEAM_COLORS.map(team=>{
                  const group = roundParticipants.filter(p=>roster.some(r=>r.player_id===p.id && r.team_color===team.key))
                  if (!group.length) return null
                  const picked = group.every(p=>wins[p.id]) && roundParticipants.filter(p=>wins[p.id]).length === group.length
                  return <button type="button" key={team.key} aria-pressed={picked} onClick={()=>{
                    startRoundDraft(); setManualWinners(false); setWins(picked ? {} : Object.fromEntries(group.map(p=>[p.id,true])))
                  }}><i className={'vra-'+team.key}/>{team.name} · {group.length}{picked && ' ✓'}</button>
                })}</div><small>הצבע מחליף את הבחירה. אפשר לתקן את הרשימה ידנית.</small>
                <p className="vra-selected">{roundParticipants.filter(p=>wins[p.id]).map(p=>p.name).join(' · ')}</p>
                <button className="vra-adjust" aria-expanded={manualWinners} type="button" onClick={()=>setManualWinners(v=>!v)}>{manualWinners ? 'סגירת הרשימה' : 'בחירה ותיקון לפי שחקן'}</button></div>}
              {isDraw ? <div className="empty">הוגדר תיקו — אין צורך לבחור מנצחים.</div> : loading ? <div className="empty">טוען שחקנים…</div> : roundParticipants.length === 0 ? <div className="empty">אין משתתפים רשומים למחזור הזה. ודא שיש חלוקת כוחות מאושרת או סמן נוכחות ידנית.</div> : allocation && !manualWinners ? null : roundParticipants.map(p => (
                <button
                  type="button"
                  className={`winner-row ${wins[p.id] ? 'selected' : ''}`}
                  key={p.id}
                  aria-pressed={Boolean(wins[p.id])} onClick={() => toggleWinner(p.id)}
                >
                  <span className="player admin-player">
                    {isCoach(p) ? <CoachAvatar /> : <img src={p.photo_url || avatarFallback(p.name)} alt="" />}
                    <b>{p.name}</b>
                  </span>
                  <span className="winner-check" aria-hidden="true">{wins[p.id] ? '✓' : ''}</span>
                  <span className="winner-label">{wins[p.id] ? 'מנצח' : 'סמן כמנצח'}</span>
                </button>
              ))}
            </div>

            {!isDraw && <div className="card round-points-panel">
              <div>
                <span className="eyebrow">שלב 2</span>
                <h2>כמה נקודות לתת לכל המנצחים?</h2>
                <p>הניקוד שנבחר יחול על כל השחקנים שסומנו כמנצחים במחזור הזה.</p>
              </div>
              <div className="global-score-buttons" role="group" aria-label="ניקוד לכל המנצחים">
                {[1, 2, 3].map(n => (
                  <button
                    type="button"
                    key={n}
                    aria-pressed={roundPoints === n}
                    className={roundPoints === n ? 'selected' : ''}
                    onClick={() => toggleRoundPoints(n)}
                  >
                    <b>{n}</b>
                    <span>{n === 1 ? 'נקודה' : 'נקודות'}</span>
                  </button>
                ))}
              </div>
              <small className="points-hint">לחיצה נוספת על אותו ניקוד מבטלת את הבחירה.</small>
            </div>}
            <div className="card round-points-panel"><div><span className="eyebrow">שלב 3</span><h2>תיקו בין הקבוצות ללא אלופי מחזור</h2><p>אפשר לשמור מחזור ללא מנצחים וללא ניקוד.</p></div><button type="button" className={`secondary ${isDraw ? 'selected' : ''}`} aria-pressed={isDraw} onClick={() => { startRoundDraft(); setIsDraw(v => !v); setWins({}); setRoundPoints(null) }}>{isDraw ? '✓ תיקו ללא אלופי מחזור — נבחר' : 'סמן תיקו ללא אלופי מחזור'}</button></div>

            <details className="card red-card-panel" key={'cards-'+roundNumber}>
              <summary>כרטיסים אדומים · {roundParticipants.filter(p=>redCards[p.id]).length}</summary>
              <div><span className="eyebrow">משמעת</span><h2>🟥 כרטיסים אדומים במחזור</h2><p>סמן שחקנים שקיבלו כרטיס אדום. האפשרות אינה משנה את הניקוד או את רשימת המנצחים.</p></div>
              {!redCardFeatureReady ? (
                <p className="red-card-unavailable">שמירת כרטיסים אדומים תופעל לאחר עדכון מסד הנתונים של הליגה.</p>
              ) : roundParticipants.length ? (
                <div className="red-card-player-grid">
                  {roundParticipants.map(p => <button type="button" key={p.id} className={`red-card-player ${redCards[p.id] ? 'selected' : ''}`} aria-pressed={Boolean(redCards[p.id])} onClick={() => toggleRedCard(p.id)}>
                    <span>{p.name}</span><strong>🟥 {redCards[p.id] ? 'סומן' : 'סמן'}</strong>
                  </button>)}
                </div>
              ) : <p>בחר תחילה משתתפים למחזור.</p>}
            </details>

            <details className="card weekly-upload" key={'photo-'+roundNumber} open={!!winnerFile || !!editingRoundId || needsPhoto}>
              <summary>תמונת מחזור · {winnerFile ? 'נבחרה תמונה' : 'אופציונלי'}</summary>
              <div>
                <span className="eyebrow">{isDraw ? 'תמונת תיקו בין הקבוצות' : 'תמונת ניצחון שבועית'}</span>
                <h2>{isDraw ? 'תיקו בין הקבוצות' : `זוכי מחזור ${roundNumber || '—'}`}</h2>
                <p>אפשר להעלות תמונה אחת שתופיע בעמוד הראשי ובארכיון הציבורי.</p>
              </div>
              <div className="upload-fields">
                <input type="file" accept="image/*" onChange={e => {startRoundDraft(); setNeedsPhoto(false); setWinnerFile(e.target.files?.[0] || null)}} />
                {(photoPreviewUrl || rounds.find(r => Number(r.round_number) === Number(roundNumber))?.winner_photo_url) && (
                  <div className="photo-crop-editor">
                    <div className="photo-crop-preview">
                      <img src={photoPreviewUrl || rounds.find(r => Number(r.round_number) === Number(roundNumber))?.winner_photo_url} alt="תצוגה מקדימה של חיתוך התמונה" style={{objectPosition: `center ${winnerPhotoPosition}%`}} />
                    </div>
                    {photoFocusReady ? (
                      <>
                        <label>מיקום אנכי בתמונה: <b>{winnerPhotoPosition}%</b>
                          <input type="range" min="0" max="100" step="1" value={winnerPhotoPosition} onChange={e => {startRoundDraft();setWinnerPhotoPosition(Number(e.target.value))}} />
                        </label>
                        <small>הזז את המחוון כדי למקם את ראשי השחקנים במסגרת. פתיחת התמונה בגודל מלא תציג את התמונה ללא חיתוך.</small>
                        {!winnerFile && rounds.some(r => Number(r.round_number) === Number(roundNumber) && r.winner_photo_url) && (
                          <button type="button" className="secondary" disabled={busy} onClick={savePhotoFocus}>שמור מיקום תמונה בלבד</button>
                        )}
                      </>
                    ) : <small className="red-card-unavailable">שמירת מיקום התמונה תתאפשר לאחר עדכון מסד הנתונים.</small>}
                  </div>
                )}
              </div>
            </details>

            <div className="vra-preview" aria-live="polite">מחזור {roundNumber} · {roundParticipants.length} שחקני ליגה · {isDraw ? 'תיקו' : roundParticipants.filter(p=>wins[p.id]).length+' מנצחים · '+(roundPoints||0)+' נק׳ לכל מנצח'}</div>
            <button className="primary big" disabled={busy || loading || !historyReady || allocationLoading || Boolean(allocationError)} onClick={saveRound}>{busy ? 'שומר…' : 'שמור מחזור'}</button>
          </section>
        )}

        {tab === 'players' && (
          <section>
            <div className="section-title"><div><span className="eyebrow">ADMIN</span><h1>ניהול שחקנים</h1></div></div>

            <form className="card add-player" onSubmit={addPlayer}>
              <h2>הוסף שחקן</h2>
              <div className="form-grid">
                <input type="text" placeholder="שם פרטי" value={newFirstName} onChange={e => setNewFirstName(e.target.value)} required />
                <input type="text" placeholder="שם משפחה" value={newLastName} onChange={e => setNewLastName(e.target.value)} />
                <input type="file" accept="image/*" onChange={e => setNewPhoto(e.target.files?.[0] || null)} />
              </div>
              <button className="primary" disabled={busy}>{busy ? 'מוסיף…' : 'הוסף שחקן'}</button>
            </form>

            <PlayerBin players={deletedPlayers} disabled={busy || loading} onSelect={setRemoval}/>
            {removal && <RemovalDialog player={removal} onClose={()=>setRemoval(null)} onChange={applyRosterChange}/>}
            {rosterNotice && <div className="vra-roster-notice" role="status">{rosterNotice}</div>}
            <div className="card manage-list manage-list-v3">
              {managedPlayers.length > 0 && <div className="manage-list-head"><span>שחקן</span><span>דירוג שחקן</span><span>סטטוס</span><span>פעולות</span></div>}
              {managedPlayers.length === 0 ? <div className="empty">{loading ? 'טוען…' : 'אין שחקנים ברשימה.'}</div> : managedPlayers.map(p => {
                const playerOverall = overallRating(ratings[p.id])
                return (
                <div key={p.id} className={`${!p.is_active && !isGuestPlayer(p) ? 'inactive-row ' : ''}${isCoach(p) ? 'coach-row ' : ''}${isGuestPlayer(p) ? 'guest-player-row ' : ''}${editingPlayerId === p.id ? 'editing-row' : ''}`.trim()}>
                  {editingPlayerId === p.id ? (
                    <div className="player-edit-panel">
                      <div className="player-edit-head">
                        {isCoach(p) ? <CoachAvatar /> : isGuestPlayer(p) ? <GuestAvatar /> : <img src={p.photo_url || avatarFallback(p.name)} alt="" />}
                        <div>
                          <b>עריכת שחקן</b>
                          <small>אפשר לשנות שם פרטי, שם משפחה וגם להחליף תמונה.</small>
                        </div>
                      </div>
                      <div className="player-edit-fields">
                        <input
                          type="text"
                          placeholder="שם פרטי"
                          value={editFirstName}
                          onChange={e => setEditFirstName(e.target.value)}
                        />
                        <input
                          type="text"
                          placeholder="שם משפחה"
                          value={editLastName}
                          onChange={e => setEditLastName(e.target.value)}
                        />
                        <label className="edit-photo-field">
                          <span>החלפת תמונה (אופציונלי)</span>
                          <input type="file" accept="image/*" onChange={e => setEditPhoto(e.target.files?.[0] || null)} />
                        </label>
                        {guestSchemaReady && !isCoach(p) && <label className="guest-editor-field">
                          <span>סוג משתתף</span>
                          <select value={editGuestLevel} onChange={e => setEditGuestLevel(e.target.value)}>
                            <option value="">שחקן ליגה רגיל</option>
                            <option value="7">שחקן מזדמן · רמה 7</option>
                            <option value="5">שחקן מזדמן · רמה 5</option>
                            <option value="3">שחקן מזדמן · רמה 3</option>
                          </select>
                          <small>שחקן מזדמן מופיע רק בחלוקת הכוחות; לא בטבלה ולא בניקוד.</small>
                        </label>}
                      </div>
                      <div className="player-edit-actions">
                        <button type="button" className="primary compact" disabled={busy} onClick={() => savePlayerEdit(p)}>
                          {busy ? 'שומר…' : 'שמור שינויים'}
                        </button>
                        <button type="button" className="secondary" disabled={busy} onClick={cancelEditPlayer}>ביטול</button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <span className="player">
                        {isCoach(p) ? <CoachAvatar /> : isGuestPlayer(p) ? <GuestAvatar /> : <img src={p.photo_url || avatarFallback(p.name)} alt="" />}
                        <span className="player-text"><b>{guestDisplayName(p)}</b>{isCoach(p) && <small>מאמן • משתתף בחלוקה לפי הצורך</small>}{isGuestPlayer(p) && <small className="guest-badge">⚽ {guestBadge(p)} · חלוקת כוחות בלבד</small>}</span>
                      </span>
                      <span className={`player-rating-badge ${ratingLevelClass(isGuestPlayer(p) ? guestLevel(p) : playerOverall)}`}>{isGuestPlayer(p) ? guestLevel(p) : playerOverall ?? '—'}</span>
                      <span>{isCoach(p) ? 'מאמן' : isGuestPlayer(p) ? 'מזדמן' : p.is_active ? 'פעיל' : 'מוסתר'}</span>
                      <span className="manage-actions">
                        {!isGuestPlayer(p) && <button type="button" className="secondary skill-button" onClick={() => setRatingPlayer(p)}>נתונים</button>}
                        <button type="button" className="secondary" onClick={() => startEditPlayer(p)}>ערוך</button>
                        {!isGuestPlayer(p) && <button type="button" className={p.is_active ? 'secondary' : 'restore'} disabled={busy || loading} onClick={() => togglePlayer(p)}>
                          {p.is_active ? 'הסתר' : 'החזר'}
                        </button>}
                        <button type="button" className="vra-remove" disabled={busy || loading}
                          aria-label={'מחק את '+p.name} onClick={()=>setRemoval(p)}>מחק</button>
                      </span>
                    </>
                  )}
                </div>
              )})}
            </div>
          </section>
        )}

        {tab === 'teams' && (
          <TeamBuilder players={players} rounds={rounds} editSessionId={teamEditSessionId} onDraftRisk={setTeamAtRisk} onResult={finishLineup} />
        )}

        {(tab === 'analytics' || tab === 'personal') && (
          <TeamAnalytics players={players} playersLoading={loading} personalOnly={tab === 'personal'}
            adminRange={analysisRange} onRangeChange={setAnalysisRange}
            adminId={personalPlayerId} onPlayerChange={setPersonalPlayerId}
            onOpenPersonal={playerId => {
              setPersonalPlayerId(playerId)
              changeTab('personal')
            }} />
        )}

        {tab === 'history' && (
          <section>
            <div className="section-title admin-history-title">
              <div><span className="eyebrow">ADMIN</span><h1>ארכיון</h1></div>
              <div className="admin-history-tabs">
                <button type="button" className={historyMode === 'photos' ? 'active' : ''} onClick={() => setHistoryMode('photos')}>📸 היסטוריית תמונות ניצחון</button>
                <button type="button" className={historyMode === 'teams' ? 'active' : ''} onClick={() => setHistoryMode('teams')}>⚽ היסטוריית חלוקה לקבוצות</button>
              </div>
            </div>
            {historyMode === 'photos' ? (
              <div className="admin-round-grid">
                {rounds.length === 0 ? <div className="empty card">עדיין אין מחזורים.</div> : rounds.map(r => {
                  const roundResults = results.filter(x => x.round_id === r.id)
                  return (
                    <article className="card admin-round-card" key={r.id}>
                      {r.winner_photo_url && <button type="button" className="admin-round-photo-button" onClick={() => setAdminPhotoLightbox({url:r.winner_photo_url,alt:`זוכי מחזור ${r.round_number}`})}><span className="archive-round-tag">מחזור {r.round_number}</span><img src={r.winner_photo_url} alt={`זוכי מחזור ${r.round_number}`} style={{objectPosition:`center ${r.winner_photo_position ?? 16}%`}} /></button>}
                      <div className="admin-round-body">
                        <div>
                          <span className="eyebrow">מחזור {r.round_number}</span>
                          <h3>{formatDate(r.round_date)}</h3>
                          {r.winner_caption === 'תיקו בין הקבוצות ללא אלופי מחזור' && <strong className="draw-round-label">תיקו בין הקבוצות</strong>}
                          <p>{roundResults.length} שחקנים • {roundResults.reduce((sum, x) => sum + x.points, 0)} נקודות חולקו{redCardFeatureReady ? ` • ${roundResults.filter(x => x.red_card).length} כרטיסים אדומים` : ''}</p>
                        </div>
                        <button className="secondary" disabled={busy || !historyReady || loading} onClick={() => loadRoundForEditing(r)}>ערוך מחזור</button>
                      </div>
                    </article>
                  )
                })}
              </div>
            ) : (
              <TeamHistoryPanel players={players} rounds={rounds} ready={historyReady && !loading} onEdit={editSavedTeamAllocation} />
            )}
          </section>
        )}

        <PhotoLightbox url={adminPhotoLightbox?.url} alt={adminPhotoLightbox?.alt} onClose={() => setAdminPhotoLightbox(null)} />

        {ratingPlayer && (
          <RatingEditor
            player={ratingPlayer}
            initialRating={ratings[ratingPlayer.id]}
            onClose={() => setRatingPlayer(null)}
            onSaved={payload => setRatings(prev => ({ ...prev, [payload.player_id]: payload }))}
          />
        )}
      </main>
    </div>
  )
}

function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/archive" element={<PublicArchive />} />
        <Route path="/statistics" element={<PublicStatistics />} />
        <Route path="/personal-analysis" element={<PublicPersonalAnalysis />} />
        <Route path="/player/:id" element={<Player />} />
        <Route path="/admin" element={<Admin />} />
      </Routes>
    </BrowserRouter>
  )
}

createRoot(document.getElementById('root')).render(<App />)
