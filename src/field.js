export function avatarFallback(name = '') {
  const initials = String(name).replace(/[^\p{L}\p{N}\s]/gu, '').trim().split(/\s+/).slice(0, 2).map(s=>s.charAt(0)).join('')
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80"><rect width="80" height="80" fill="#1b3856"/><text x="40" y="51" text-anchor="middle" fill="#bdf5ff" font-family="Arial" font-size="30" font-weight="bold">${initials || 'V'}</text></svg>`)
}
export const today = () => new Intl.DateTimeFormat('sv-SE', {timeZone:'Asia/Jerusalem'}).format(new Date())
export const compareLeaderboard = (a, b) =>
  Number(b.total_points) - Number(a.total_points) || Number(b.total_wins) - Number(a.total_wins) ||
  String(a.name || '').localeCompare(String(b.name || ''), 'he')
export function buildRankMap(items) {
  const sorted = [...items].sort(compareLeaderboard)
  return sorted.reduce((acc, p, index) => {
    const prev = sorted[index-1]
    const tied = prev && Number(prev.total_points) === Number(p.total_points) && Number(prev.total_wins) === Number(p.total_wins)
    acc[p.id] = tied ? acc[prev.id] : index + 1
    return acc
  }, {})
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
