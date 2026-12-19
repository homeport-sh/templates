import { and, eq, gt, lte, min, or } from 'drizzle-orm'
import { changed } from '@rsc-kit/core/changed'
import { database } from '@/db'
import { marks, pages } from '@/db/schema'
import { env } from '@/env'
import { tagsOf } from './pages'

// A page with a date is shown from it (pages.ts isLive), but homeport's edge
// keeps the copy it had until told otherwise, and nothing is saved at that
// moment to tell it. So homeport drains this as the app's queue
// (homeport.yaml queue:, src/commands/queue:drain.ts): each drain drops the
// copies of the pages whose date came since the last one, and says when the
// next date is, which is when homeport drains again. Nothing runs in between.

const MARK = 'schedule'

export interface Counts {
  /** Pages whose date came, their copies dropped. */
  processed: number
  failed: number
  waiting: number
  /** The next date, in Unix seconds; 0 when there is none. */
  nextDue: number
}

/** Drops the copies of the pages whose date came, and prints homeport's line. */
export async function runSchedule({ log = console.log }: { log?: (line: string) => void } = {}): Promise<Counts> {
  const db = database()
  const now = new Date()
  const [mark] = await db.select().from(marks).where(eq(marks.name, MARK))
  const since = mark?.at ?? new Date(0)
  const came = (column: typeof pages.publishAt) => and(gt(column, since), lte(column, now))
  const due = await db
    .select({ slug: pages.slug })
    .from(pages)
    .where(and(eq(pages.published, true), or(came(pages.publishAt), came(pages.unpublishAt))))
  if (due.length > 0) await changed(...new Set(due.flatMap(({ slug }) => tagsOf(slug))))
  await db.insert(marks).values({ name: MARK, at: now }).onConflictDoUpdate({ target: marks.name, set: { at: now } })

  const [next] = await db
    .select({ publish: min(pages.publishAt), unpublish: min(pages.unpublishAt) })
    .from(pages)
    .where(and(eq(pages.published, true), or(gt(pages.publishAt, now), gt(pages.unpublishAt, now))))
  const later = [next?.publish, next?.unpublish].filter((at): at is Date => !!at && at > now)
  const nextDue = later.length > 0 ? Math.floor(Math.min(...later.map((at) => at.getTime())) / 1000) : 0

  const counts = { processed: due.length, failed: 0, waiting: 0, nextDue }
  log(`homeport-queue: processed=${counts.processed} failed=0 waiting=0 next_due=${nextDue}`)
  return counts
}

/** Tells homeport the schedule changed (HOMEPORT_QUEUE_KICK_URL). Never throws: a missed kick waits for homeport's next look. */
export async function kick(): Promise<void> {
  if (!env.HOMEPORT_QUEUE_KICK_URL) return
  try {
    await fetch(env.HOMEPORT_QUEUE_KICK_URL, { method: 'POST', signal: AbortSignal.timeout(3000) })
  } catch {
    // homeport drains it at its next look
  }
}
