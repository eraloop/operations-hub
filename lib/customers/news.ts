/** The updates a business sent to its app (News), as a customer sees them. Read defensively: the database function gives public text only. */

export interface NewsItem {
  id: string
  body: string
  /** An https address of a picture the business uploaded; null without one. */
  photoUrl: string | null
  /** When it went out. */
  at: string
}

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value : null)

/** What customer_news() says: at most three, newest first; anything not shaped like news is left out. */
export function parseNews(data: unknown): NewsItem[] {
  if (!Array.isArray(data)) return []
  return data.slice(0, 3).flatMap((row): NewsItem[] => {
    if (!row || typeof row !== 'object') return []
    const r = row as Record<string, unknown>
    const id = text(r.id)
    const body = text(r.body)
    const at = text(r.at)
    if (!id || !body || !at || Number.isNaN(new Date(at).getTime())) return []
    const photo = text(r.photo_url)
    return [{ id, body, photoUrl: photo && /^https:\/\/\S+$/.test(photo) ? photo : null, at }]
  })
}
