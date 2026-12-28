export function canDraw(session, colors) {
  const keys = session?.selected_team_colors
  return session?.status === 'confirmed' && Array.isArray(keys) &&
    [3,4].includes(keys.length) && keys.length === session.team_count &&
    new Set(keys).size === keys.length && keys.every(key=>colors.some(c=>c.key===key))
}

export function isOrder(order, keys) {
  return Array.isArray(order) && order.length === keys.length &&
    new Set(order).size === keys.length && keys.every(key=>order.includes(key))
}

// Fisher–Yates. Reject the incomplete range instead of giving a color an extra chance.
export function shuffleKits(keys, randomByte = () => crypto.getRandomValues(new Uint8Array(1))[0]) {
  const order = [...keys]
  for (let n=order.length; n>1; n--) {
    let value
    do { value = randomByte() } while (value >= 256 - 256 % n)
    const j = value % n
    ;[order[n-1],order[j]] = [order[j],order[n-1]]
  }
  return order
}

export async function drawOnce(db, session) {
  const keys = session.selected_team_colors
  if (isOrder(session.opening_order, keys)) return session.opening_order
  const match = request => request.eq('id',session.id).eq('status','confirmed').eq('revision',session.revision)
  const fields = 'opening_order'
  // Only the first admin can fill an empty order for this exact saved roster.
  let response = await match(db.from('training_sessions').update({opening_order:shuffleKits(keys)}))
    .is('opening_order',null).select(fields).maybeSingle()
  if (!response.error && !response.data) {
    response = await match(db.from('training_sessions').select(fields)).maybeSingle()
  }
  if (response.error) throw new Error('לא התקבל אישור להגרלה. בדקו את החיבור ונסו שוב.')
  const order = response.data?.opening_order
  if (!isOrder(order,keys)) throw new Error('החלוקה השתנתה. רעננו את המסך כדי לקבל את הקבוצות המעודכנות.')
  return order
}
