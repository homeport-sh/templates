import { and, desc, eq, sql } from 'drizzle-orm'
import type { Member } from '@/auth'
import { database } from '@/db'
import { pages, pageVersions, waiting, type Page } from '@/db/schema'
import { addressOf, cssRefusal, draftRefusal, gone, pageById, savePage, stale, type Draft, type Saved } from './pages'

// Changes to a page that wait to be put live, and what the page was before.
//
// Both kinds of save, waiting and live, add one to the page's version, and
// each says which version it started from. So nobody writes over what they
// haven't seen, and nobody puts live what was changed after they looked.

/** A page's own fields as kept in JSON, its dates as text. */
export type KeptDraft = Omit<Draft, 'publishAt' | 'unpublishAt'> & { publishAt: string | null; unpublishAt: string | null }

/** What an editor can change of a page. */
export function draftOf(page: Page): Required<Draft> {
  const { slug, title, description, shareImage, css, published, publishAt, unpublishAt, noindex, content } = page
  return { slug, title, description, shareImage, css, published, publishAt, unpublishAt, noindex, content }
}
export const toKeep = (draft: Draft): KeptDraft => ({ ...draft, publishAt: draft.publishAt?.toISOString() ?? null, unpublishAt: draft.unpublishAt?.toISOString() ?? null })
const fromKept = ({ publishAt, unpublishAt, ...draft }: KeptDraft): Draft => ({
  ...draft,
  publishAt: publishAt ? new Date(publishAt) : null,
  unpublishAt: unpublishAt ? new Date(unpublishAt) : null,
})

/** The changes to a page that wait, who saved them last and when, or null. */
export async function waitingFor(id: string): Promise<{ draft: Draft; by: string; at: Date } | null> {
  const [row] = await database().select().from(waiting).where(eq(waiting.pageId, id))
  return row ? { draft: fromKept(row.draft), by: row.by, at: row.at } : null
}

/** What putting a draft live does that looking at it doesn't show. */
export function besidesTheLook(page: Page, draft: Draft): string[] {
  const said: string[] = []
  if (page.published !== draft.published) said.push(draft.published ? 'shows the page to visitors' : 'takes the page off the site')
  if (page.slug !== draft.slug) said.push(`moves it from ${addressOf(page.slug)} to ${addressOf(draft.slug)}`)
  if (page.title !== draft.title) said.push(`changes its title from “${page.title}”`)
  if (page.description !== draft.description) said.push('changes its search description')
  if (page.shareImage !== draft.shareImage) said.push('changes its share image')
  return said
}

/** One more on the page's version, if it is still the one asked for: visitors see no difference, so no kept copy is dropped. */
const stepped = (id: string, version: number) =>
  ({ set: { version: sql`${pages.version} + 1` }, where: and(eq(pages.id, id), eq(pages.version, version)) }) as const

/** Keeps changes beside the page: the site stays as it is until they are put live. */
export async function keepForLater(id: string, version: number, draft: Draft, by: Member): Promise<Saved> {
  const refusal = draftRefusal(draft)
  if (refusal) return refusal
  const [before, held] = await Promise.all([pageById(id), waitingFor(id)])
  if (!before) return gone()
  // over CSS the owner left waiting, a member still saves the rest
  if (draft.css !== (held?.draft ?? before).css && !by.roles.includes('owner')) return cssRefusal()
  return database().transaction(async (tx) => {
    const { set, where } = stepped(id, version)
    const [page] = await tx.update(pages).set(set).where(where).returning()
    if (!page) return stale()
    const row = { draft: toKeep(draft), by: by.name, at: new Date() }
    await tx.insert(waiting).values({ pageId: id, ...row }).onConflictDoUpdate({ target: waiting.pageId, set: row })
    return { page }
  })
}

/** Drops the changes that wait. The page stays as visitors see it. */
export async function discardWaiting(id: string, version: number): Promise<Saved> {
  return database().transaction(async (tx) => {
    const { set, where } = stepped(id, version)
    const [page] = await tx.update(pages).set(set).where(where).returning()
    if (!page) return stale()
    await tx.delete(waiting).where(eq(waiting.pageId, id))
    return { page }
  })
}

/** Makes the changes that wait what visitors see. */
export async function putLive(id: string, version: number, by: Member): Promise<Saved> {
  const held = await waitingFor(id)
  if (!held) return { refused: 'Nothing is waiting: these changes were put live or discarded.' }
  return savePage(id, version, held.draft, by)
}

/** What a page was, newest first: its title, who replaced it and when. */
export async function earlierVersions(id: string) {
  return database()
    .select({ id: pageVersions.id, title: sql<string>`${pageVersions.draft}->>'title'`, by: pageVersions.by, at: pageVersions.at })
    .from(pageVersions)
    .where(eq(pageVersions.pageId, id))
    .orderBy(desc(pageVersions.version))
}

/** One earlier version of this page, or null: another page's is not found. */
export async function earlierVersion(id: string, versionId: string): Promise<{ draft: Draft; by: string; at: Date } | null> {
  if (![id, versionId].every((one) => /^[0-9a-f-]{36}$/i.test(one))) return null
  const [row] = await database()
    .select()
    .from(pageVersions)
    .where(and(eq(pageVersions.id, versionId), eq(pageVersions.pageId, id)))
  return row ? { draft: fromKept(row.draft), by: row.by, at: row.at } : null
}

/**
 * Puts an earlier version's words, blocks and look back on the site. Where
 * the page is and who can see it stay as they are now: links to it keep working.
 */
export async function bringBack(id: string, version: number, versionId: string, by: Member): Promise<Saved> {
  const [page, held, old] = await Promise.all([pageById(id), waitingFor(id), earlierVersion(id, versionId)])
  if (!page) return gone()
  if (!old) return { refused: 'That version is no longer kept.' }
  if (held) return { refused: 'This page has changes waiting. Put them live or discard them first.' }
  const { slug, published, publishAt, unpublishAt, noindex } = page
  return savePage(id, version, { ...old.draft, slug, published, publishAt, unpublishAt, noindex }, by)
}
