import { Suspense } from 'react'
import { notFound } from '@rsc-kit/core/not-found'
import { currentUser } from '@/auth'
import { Drawn, specs } from '@/blocks'
import { drawingKey } from '@/blocks/spec'
import { Editor } from '@/editor/editor'
import { pageById } from '@/site/pages'
import { safeCss, siteSettings, themeCss } from '@/site/settings'
import { hasBucket } from '@/site/storage'

type Props = { params: Promise<{ id: string }> }

/**
 * The visual editor. Everything on the canvas is drawn here, by the same
 * server components the site uses: each block on the page, and one of each
 * kind as it looks when first dropped, so both show without asking again.
 */
export default function EditPage({ params }: Props) {
  return (
    <div className="fixed inset-0 z-50 bg-background">
      <Suspense fallback={<p className="grid h-full place-items-center text-muted-foreground">Opening the editor…</p>}>
        <Loaded params={params} />
      </Suspense>
    </div>
  )
}

async function Loaded({ params }: Props) {
  const page = await pageById((await params).id)
  if (!page) notFound()
  const [look, user] = await Promise.all([siteSettings(), currentUser()])

  const kinds = specs()
  const drawn = [...page.content, ...Object.entries(kinds).map(([type, { start }]) => ({ type, props: start }))]
    .filter(({ type }) => Object.hasOwn(kinds, type))
    .map(({ type, props }) => ({ key: drawingKey(type, kinds[type], props), ui: <Drawn type={type} props={props} /> }))

  const { id, version, slug, title, description, shareImage, css, published, noindex, content } = page
  const iso = (at: Date | null) => (at ? at.toISOString() : '')
  const preview = { css: [themeCss(look), safeCss(look.css)].filter(Boolean).join('\n'), scheme: look.scheme, logo: look.logo }
  return (
    <Editor
      page={{ id, version, slug, title, description, shareImage, css, published, publishAt: iso(page.publishAt), unpublishAt: iso(page.unpublishAt), noindex, content }}
      kinds={kinds}
      drawn={drawn}
      uploads={hasBucket()}
      preview={preview}
      owner={!!user?.roles.includes('owner')}
    />
  )
}
