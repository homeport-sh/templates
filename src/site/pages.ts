import { and, desc, eq, gt, isNull, lte, notInArray, or, sql } from 'drizzle-orm'
import { cache } from '@rsc-kit/core/cache'
import { changed } from '@rsc-kit/core/changed'
import type { Member } from '@/auth'
import type { Content } from '@/blocks/spec'
import { database } from '@/db'
import { pages, pageVersions, waiting, type Page } from '@/db/schema'
import { settingsTag } from './links'
import { kick } from './schedule'
import { VERSIONS_KEPT } from './settings'
import { draftOf, toKeep } from './waiting'

/** The page served at /. */
export const HOME = 'home'
export const SLUG = /^[a-z0-9-]+(\/[a-z0-9-]+)*$/
/** Addresses the app answers itself. */
const TAKEN = new Set(['admin', 'api', 'mcp'])
/** The posts are the pages under blog/; /blog itself lists them (src/app/blog). */
export const BLOG = 'blog'

export const tag = (slug: string) => `page:${slug}`
/** Kept answers a page is in: its own, the sitemap's, and the blog's when it is a post. */
export const tagsOf = (slug: string) => [tag(slug), 'sitemap', ...(slug.startsWith(`${BLOG}/`) ? [BLOG] : [])]
export const addressOf = (slug: string) => (slug === HOME ? '/' : `/${slug}`)

/** A share card must be absolute: an https address, as the bucket's are. */
const shareImageRefusal = (url: string) =>
  url === '' || /^https:\/\/[^\s"'<>]+$/i.test(url) ? null : { refused: 'The share image needs a full address, starting https://', field: 'shareImage' as const }

/** Why an address can't be a page's, or null. */
export function slugRefusal(slug: string): string | null {
  if (slug.length > 200 || !SLUG.test(slug)) return 'Lowercase letters, digits and dashes, with / between parts: pricing/teams.'
  if (TAKEN.has(slug.split('/')[0])) return `/${slug.split('/')[0]} is used by the site itself.`
  if (slug === BLOG) return '/blog lists the posts: a post goes under it, as blog/hello.'
  return null
}

/**
 * Whether a visitor is shown a page now: published, and between its dates.
 * Asked after the cache, so a page is shown from its date and not when a
 * kept answer runs out; the edge's copy is dropped at the date by the
 * schedule's drain (schedule.ts).
 */
export function isLive(page: Pick<Page, 'published' | 'publishAt' | 'unpublishAt'>, now = new Date()): boolean {
  // a kept page's dates come back from the cache as text
  const time = (at: Date | string | null) => (at ? new Date(at).getTime() : null)
  const from = time(page.publishAt)
  const until = time(page.unpublishAt)
  return page.published && (from === null || from <= now.getTime()) && (until === null || until > now.getTime())
}

/** When a page shows, to compare across a save. */
const whenShown = ({ published, publishAt, unpublishAt }: Page) => JSON.stringify([published, publishAt, unpublishAt])

/** What the admin's list says of a page. */
export function statusOf(page: Pick<Page, 'published' | 'publishAt' | 'unpublishAt'>, now = new Date()): 'Live' | 'Scheduled' | 'Ended' | 'Draft' {
  if (!page.published) return 'Draft'
  if (isLive(page, now)) return 'Live'
  return page.publishAt && new Date(page.publishAt) > now ? 'Scheduled' : 'Ended'
}

/** The pages a visitor is shown now, for a query: published, and between their dates. */
export const showing = and(
  eq(pages.published, true),
  or(isNull(pages.publishAt), lte(pages.publishAt, sql`now()`)),
  or(isNull(pages.unpublishAt), gt(pages.unpublishAt, sql`now()`)),
)

/** What the sitemap lists: the pages shown now that search engines may list. */
export const listedPages = cache(
  async () => {
    const rows = await database()
      .select({ slug: pages.slug, updatedAt: pages.updatedAt })
      .from(pages)
      .where(and(showing, eq(pages.noindex, false)))
      .orderBy(pages.slug)
    return rows.map(({ slug, updatedAt }) => ({ slug, updatedAt: updatedAt.toISOString() }))
  },
  { key: 'pages.listed', revalidate: 3600, tags: () => ['sitemap'] },
)

const bySlug = cache(
  async (slug: string): Promise<Page | null> =>
    (await database().select().from(pages).where(and(eq(pages.slug, slug), eq(pages.published, true))))[0] ?? null,
  { key: 'pages.bySlug', revalidate: 3600, tags: (slug) => [tag(slug)] },
)

/** The published page at an address, or null. Junk is refused without asking the database. */
export async function pageAt(path: string): Promise<Page | null> {
  if (path === HOME) return null // it lives at /, not also at /home
  const slug = path === '' ? HOME : path
  if (slugRefusal(slug)) return null
  const page = await bySlug(slug)
  return page && isLive(page) ? page : null
}

/** Every page, for the settings to link to: its title, address and whether it shows. */
export async function pagesToLink() {
  const rows = await database()
    .select({ id: pages.id, title: pages.title, slug: pages.slug, published: pages.published, publishAt: pages.publishAt, unpublishAt: pages.unpublishAt })
    .from(pages)
    .orderBy(pages.title)
  return rows.map((page) => ({ id: page.id, title: page.title, at: addressOf(page.slug), status: statusOf(page) }))
}

export async function pageById(id: string): Promise<Page | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null
  return (await database().select().from(pages).where(eq(pages.id, id)))[0] ?? null
}

export interface Draft {
  slug: string
  title: string
  description: string
  /** The picture a shared link shows, over the site's own: a full https address, or ''. */
  shareImage: string
  /** The owner's CSS for this page alone, shown after the site's. */
  css: string
  published: boolean
  /** Shown from then on, once published; null: at once. */
  publishAt?: Date | null
  /** No longer shown from then on; null: never ends. */
  unpublishAt?: Date | null
  /** Search engines are asked to leave it out. */
  noindex?: boolean
  content: Content
}

/** A page, or what was wrong with it. */
export type Saved = { page: Page } | { refused: string; field?: 'slug' | 'shareImage' | 'css' | 'unpublishAt' }

const datesRefusal = ({ publishAt, unpublishAt }: Draft) =>
  publishAt && unpublishAt && unpublishAt <= publishAt ? { refused: 'It has to stop showing after it starts.', field: 'unpublishAt' as const } : null

/** homeport drains the schedule soon, rather than at its next look, when a page has a date. */
async function scheduled(page: Page): Promise<void> {
  if (page.publishAt || page.unpublishAt) await kick()
}

const taken = (slug: string) => ({ refused: `Another page is already at ${addressOf(slug)}.`, field: 'slug' as const })
const isUniqueViolation = (error: unknown): boolean =>
  error instanceof Error && ((error as { errno?: unknown }).errno === '23505' || isUniqueViolation(error.cause))

/** Why a page can't be saved like this, whoever saves it, or null. */
export function draftRefusal(draft: Draft): { refused: string; field: 'slug' | 'shareImage' | 'unpublishAt' } | null {
  const refusal = slugRefusal(draft.slug)
  if (refusal) return { refused: refusal, field: 'slug' }
  return shareImageRefusal(draft.shareImage) ?? datesRefusal(draft)
}
export const cssRefusal = () => ({ refused: 'Only the app’s owner can change this page’s CSS.', field: 'css' as const })
export const gone = () => ({ refused: 'This page was deleted.' })
export const stale = () => ({ refused: 'This page was saved somewhere else since you opened it. Reload to see that version.' })

export async function createPage(draft: Draft): Promise<Saved> {
  const refusal = draftRefusal(draft)
  if (refusal) return refusal
  const [page] = await database().insert(pages).values(draft).onConflictDoNothing({ target: pages.slug }).returning()
  if (!page) return taken(draft.slug)
  await changed(...tagsOf(page.slug))
  await scheduled(page)
  return { page }
}

/**
 * Saves over the version the editor opened; a page saved since is left as it
 * is. What visitors see changes at once: what they saw before is kept to
 * bring back, and changes that waited are done with. A page's CSS is the
 * owner's to change, like the site's: anyone on the team saves the rest.
 */
export async function savePage(id: string, version: number, draft: Draft, by: Member): Promise<Saved> {
  const refusal = draftRefusal(draft)
  if (refusal) return refusal
  const before = await pageById(id)
  if (!before) return gone()
  if (before.version !== version) return stale()
  if (draft.css !== before.css && !by.roles.includes('owner')) return cssRefusal()
  let page: Page | undefined
  try {
    page = await database().transaction(async (tx) => {
      const [saved] = await tx
        .update(pages)
        .set({ ...draft, version: sql`${pages.version} + 1`, updatedAt: new Date() })
        .where(and(eq(pages.id, id), eq(pages.version, version)))
        .returning()
      if (!saved) return undefined
      await tx.delete(waiting).where(eq(waiting.pageId, id))
      const was = toKeep(draftOf(before))
      if (before.published && !Bun.deepEquals(was, toKeep(draftOf(saved)))) {
        await tx.insert(pageVersions).values({ pageId: id, version, draft: was, by: by.name })
        const newest = tx.select({ id: pageVersions.id }).from(pageVersions).where(eq(pageVersions.pageId, id)).orderBy(desc(pageVersions.version)).limit(VERSIONS_KEPT)
        await tx.delete(pageVersions).where(and(eq(pageVersions.pageId, id), notInArray(pageVersions.id, newest)))
      }
      return saved
    })
  } catch (error) {
    if (isUniqueViolation(error)) return taken(draft.slug)
    throw error
  }
  if (!page) return stale()
  // The address it had and the one it has: the old one must stop answering.
  const moved = before.slug !== page.slug || whenShown(before) !== whenShown(page)
  await changed(...new Set([...tagsOf(before.slug), ...tagsOf(page.slug), ...(moved ? await settingsTag([id]) : [])]))
  await scheduled(page)
  return { page }
}

/**
 * A copy of a page to start another from: its blocks, look and CSS, at its
 * own address, unpublished and without dates. Keeping a few unpublished
 * pages to copy is how a site has layouts of its own.
 */
export async function copyPage(id: string, to: { title: string; slug: string }): Promise<Saved> {
  const from = await pageById(id)
  if (!from) return gone()
  const { description, shareImage, css, noindex, content } = from
  return createPage({ ...to, description, shareImage, css, noindex, content, published: false, publishAt: null, unpublishAt: null })
}

export async function deletePage(id: string): Promise<void> {
  const [gone] = await database().delete(pages).where(eq(pages.id, id)).returning()
  if (gone) await changed(...tagsOf(gone.slug), ...(await settingsTag([id])))
}
