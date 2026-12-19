import { and, desc, like, sql } from 'drizzle-orm'
import { cache } from '@rsc-kit/core/cache'
import { database } from '@/db'
import { pages } from '@/db/schema'
import { BLOG, showing } from './pages'

/** Posts on a page of /blog. */
export const PER_PAGE = 10

export interface Post {
  slug: string
  title: string
  description: string
  /** When it started showing (or was made), ISO. */
  date: string
}

/**
 * The posts shown now, newest first: the pages under blog/ between their
 * dates. Kept until a post changes or one's date comes (the schedule's drain
 * says so), so the list is right without asking at each visit.
 */
export const posts = cache(
  async (page: number, per: number): Promise<{ posts: Post[]; more: boolean }> => {
    const date = sql<Date>`coalesce(${pages.publishAt}, ${pages.createdAt})`
    const rows = await database()
      .select({ slug: pages.slug, title: pages.title, description: pages.description, date })
      .from(pages)
      .where(and(showing, like(pages.slug, `${BLOG}/%`)))
      .orderBy(desc(date), desc(pages.slug))
      .limit(per + 1)
      .offset((page - 1) * per)
    return {
      posts: rows.slice(0, per).map((row) => ({ ...row, date: new Date(row.date).toISOString() })),
      more: rows.length > per,
    }
  },
  { key: 'blog.posts', revalidate: 3600, tags: () => [BLOG] },
)

/** A post's date as its reader reads it: 2 January 2026. */
export const dated = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { dateStyle: 'long', timeZone: 'UTC' })
