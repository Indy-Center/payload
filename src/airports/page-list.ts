import type { Call } from '@/components/admin/useEndpoint'

/** The pages listed on an airport's form (payload decision 0007). */

export type ListedPage = {
  id: string
  title: string
  status: 'Published' | 'Draft' | 'Published, with a newer draft'
}

type Version = { id: string; title: string; _status: 'draft' | 'published' }

/**
 * An airport's pages in order, each as its newest version has it, or why they were refused. Read
 * twice, as readers have them and with their newest drafts, since only the two together say that a
 * published page has a newer draft.
 */
export async function listPages(
  call: Call,
  airport: string,
): Promise<{ pages: ListedPage[] } | { refused: string }> {
  const query = `where[airport][equals]=${airport}&sort=order,title&select[title]=true&select[_status]=true&depth=0&pagination=false`
  const [live, newest] = await Promise.all([
    call(`/airport-pages?${query}`, 'get'),
    call(`/airport-pages?${query}&draft=true`, 'get'),
  ])
  if (!live.ok) return { refused: live.messages[0] }
  if (!newest.ok) return { refused: newest.messages[0] }

  const published = new Set(
    (live.body.docs as Version[])
      .filter(({ _status }) => _status === 'published')
      .map(({ id }) => id),
  )
  const status = ({ id, _status }: Version): ListedPage['status'] => {
    if (!published.has(id)) return 'Draft'
    return _status === 'draft' ? 'Published, with a newer draft' : 'Published'
  }
  return {
    pages: (newest.body.docs as Version[]).map((page) => ({
      id: page.id,
      title: page.title,
      status: status(page),
    })),
  }
}
