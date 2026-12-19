'use server'

import { desc } from 'drizzle-orm'
import * as z from 'zod'
import { check, Drawn } from '@/blocks'
import { database } from '@/db'
import { images } from '@/db/schema'
import { css } from '@/site/look-options'
import { isLive, savePage as save } from '@/site/pages'
import { bucket, hasBucket } from '@/site/storage'
import { ownerClient } from './client'

const moment = z.union([z.iso.datetime({ offset: true }), z.literal('')]).transform((at) => (at ? new Date(at) : null))

const props = z.object({ id: z.string().min(1).max(200) }).catchall(z.unknown())

/** A block as the site will show it, drawn here and sent as markup: the browser never has its code. */
export const drawBlock = ownerClient
  .input(z.object({ type: z.string().max(60), props: z.record(z.string(), z.unknown()) }))
  .handler(async ({ input }) => <Drawn type={input.type} props={input.props} />)

export const savePage = ownerClient
  .input(
    z.object({
      id: z.uuid(),
      version: z.number().int(),
      title: z.string().trim().min(1, 'A page needs a title.').max(200),
      description: z.string().trim().max(300),
      shareImage: z.string().trim().max(2000),
      css,
      slug: z.string().trim(),
      published: z.boolean(),
      // ISO, as the browser picked it in its own time zone; '' for none
      publishAt: moment,
      unpublishAt: moment,
      noindex: z.boolean(),
      content: z.array(z.object({ type: z.string().max(60), props })).max(300),
    }),
  )
  .handler(async ({ input: { id, version, content, ...page }, ctx }) => {
    const checked = check(content)
    if ('refused' in checked) return { refused: `Something in the ${checked.refused} block is too long or not allowed.` }
    const saved = await save(id, version, { ...page, content: checked.content }, ctx.user)
    if ('refused' in saved) return { refused: saved.refused, field: saved.field }
    const { version: now, slug, published } = saved.page
    return { saved: { version: now, slug, published, showing: isLive(saved.page) } }
  })

/** Where the browser sends an image, straight to the bucket. */
export const signImage = ownerClient.handler(async () => {
  if (!hasBucket()) throw new Error("Images need public storage: add it on this app's Storage tab in homeport")
  return bucket.presign()
})

/** Checks what was sent and keeps it. Only a key signImage made. */
export const keepImage = ownerClient
  .input(z.object({ key: z.string().regex(/^rsc-tmp\/[0-9a-f-]{36}$/), name: z.string().max(300) }))
  .handler(async ({ input }) => {
    const url = await bucket.claim(input.key, { field: 'image', tenant: null, record: null })
    await database().insert(images).values({ url, name: input.name })
    return { url }
  })

/** The newest images, to pick one again. */
export const listImages = ownerClient.query(async () =>
  database().select({ url: images.url, name: images.name }).from(images).orderBy(desc(images.createdAt)).limit(60),
)
