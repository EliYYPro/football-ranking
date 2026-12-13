import React from 'react'
import { Link } from 'react-router-dom'
import { avatarFallback } from './field'

export function Portrait({ player, eager = false }) {
  const fallback = avatarFallback(player.name)
  return <img className="vra-portrait" alt="" loading={eager ? 'eager' : 'lazy'}
    decoding="async" src={player.photo_url || fallback}
    onError={event => {
      if (event.currentTarget.getAttribute('src') !== fallback) event.currentTarget.src = fallback
    }}/>
}

// These are display slots. The badge always shows the shared competition rank.
export function LeagueLeaders({ players, ranks, onOpen }) {
  if (!players.length) return null
  const featured = players.slice(0, 5)
  const top = featured.slice(0, 3)
  const secondary = featured.slice(3)
  const tied = featured.some((player, i) => ranks[player.id] === ranks[players[i + 1]?.id])
  const singleLeader = players.length > 1 && ranks[players[1].id] !== 1
  const card = (player, slot) => {
    const rank = ranks[player.id]
    const shared = players.some(p => p.id !== player.id && ranks[p.id] === rank)
    const label = 'מקום ' + rank + (shared ? ' משותף' : '')
    return <Link key={player.id} to={'/player/' + player.id} state={{from:'/',restore:true}}
      onClick={onOpen} className={'vra-leader' + (rank===1 ? ' vra-leading' : '')}
      aria-label={label + ', ' + player.name + ', ' + player.total_points + ' נקודות, ' + player.total_wins + ' ניצחונות'}
      data-slot={slot} data-rank={rank}>
      <span className="vra-avatar">
        {rank===1 && singleLeader && <svg className="vra-crown" viewBox="0 0 32 21" aria-hidden="true">
          <path d="M4 16 1 3l8 6L16 0l7 9 8-6-3 13zm1 2h22v3H5z" fill="currentColor"/>
        </svg>}
        <Portrait player={player} eager />
        <b className="vra-place">{rank}</b>
      </span>
      <span className="vra-leader-data">
        <bdi>{player.name}</bdi>
        <strong>{player.total_points} <span>נק׳</span></strong>
        {slot<=3 && <small>{Number(player.total_wins)===1 ? 'ניצחון אחד' : player.total_wins+' ניצחונות'}</small>}
      </span>
    </Link>
  }
  return <section className="vra-leaders" aria-label="מובילי הליגה">
    <div className={'vra-podium'+(top.length===3 && singleLeader?' vra-podium-center':'')}>
      {top.map((p,i)=>card(p,i+1))}
    </div>
    {secondary.length>0 && <div className="vra-chasers">{secondary.map((p,i)=>card(p,i+4))}</div>}
    {tied && <p className="vra-tie-note">בשוויון בנקודות ובניצחונות חולקים מקום ומוצגים לפי סדר השם.</p>}
  </section>
}
