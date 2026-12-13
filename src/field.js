export function avatarFallback(name = '') {
  const initials = String(name).replace(/[^\p{L}\p{N}\s]/gu, '').trim().split(/\s+/).slice(0, 2).map(s=>s.charAt(0)).join('')
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><rect width="80" height="80" fill="#1b3856"/><text x="40" y="51" text-anchor="middle" fill="#bdf5ff" font-family="Arial" font-size="30" font-weight="bold">${initials || 'V'}</text></svg>`)
}
export const today = () => new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Jerusalem'}).format(new Date())
// Compute both snapshots from the same season. Round numbers reflect the order
// of play, even if an older result was edited later.
export function rankPlayers(players, wins, excludedRoundId = null) {
  const lastWin = new Map()
  for (const row of wins) {
    if (row.round_id === excludedRoundId || row.won === false) continue
    const number = Number(row.round?.round_number)
    if (number > (lastWin.get(row.player_id) || 0)) lastWin.set(row.player_id, number)
  }
  return [...players].sort((a,b) =>
    Number(b.total_points) - Number(a.total_points) ||
    Number(b.total_wins) - Number(a.total_wins) ||
    (lastWin.get(b.id) || 0) - (lastWin.get(a.id) || 0) ||
    String(a.name || '').localeCompare(String(b.name || ''), 'he') ||
    String(a.id).localeCompare(String(b.id))
  )
}

export function buildRankMap(ranked) {
  return Object.fromEntries(ranked.map((player, index) => [player.id, index + 1]))
}

export function rankChanges(ranked, wins, latestId, results) {
  const deltas = new Map(results.map(row => [row.player_id, row]))
  const previous = ranked.map(player => {
    const result = deltas.get(player.id)
    return {
      ...player,
      total_points: Number(player.total_points || 0) - Number(result?.points || 0),
      total_wins: Number(player.total_wins || 0) - (result?.won ? 1 : 0),
    }
  })
  const before = buildRankMap(rankPlayers(previous, wins, latestId))
  const changes = {}
  ranked.forEach(({id}, index) => {
    const from = before[id], to = index + 1
    if (from !== to) changes[id] = {from, to, label: (from > to ? 'עלה' : 'ירד') + ' ממקום ' + from + ' למקום ' + to}
  })
  return changes
}

// Callers order by a stable, unique set of columns.
export async function loadPages(query) {
  const rows = []
  for (let offset = 0; ; offset += 500) {
    const {data, error} = await query().range(offset, offset+499)
    if (error) return {data:null, error}
    rows.push(...data)
    if (data.length < 500) return {data:rows, error:null}
  }
}
