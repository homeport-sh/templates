import { Suspense } from 'react'
import Link from '@rsc-kit/core/Link'
import { notFound } from '@rsc-kit/core/not-found'
import { WaitingActions } from '@/admin/page-actions'
import { Previewed } from '@/admin/previewed'
import { When } from '@/admin/when'
import { discardWaiting, putLive } from '@/server/editor'
import { pageById } from '@/site/pages'
import { besidesTheLook, waitingFor } from '@/site/waiting'

type Props = { params: Promise<{ id: string }> }

/** A page with the changes that wait, for the team to look at before visitors do. */
export default function PreviewPage({ params }: Props) {
  return (
    <Suspense fallback={<p className="p-6 text-muted-foreground">Opening the preview…</p>}>
      <Loaded params={params} />
    </Suspense>
  )
}

async function Loaded({ params }: Props) {
  // The version first: changes saved in between are then refused, not put live unseen.
  const page = await pageById((await params).id)
  const held = page && (await waitingFor(page.id))
  if (!held) notFound()
  const also = besidesTheLook(page, held.draft)
  return (
    <Previewed
      page={held.draft}
      bar={
        <>
          <p className="mr-auto">
            <strong>Not on the site yet.</strong> Changes to “{held.draft.title}” by {held.by}, <When at={held.at.toISOString()} />
            {also.length > 0 && <span className="block text-muted-foreground">Put live, this also {also.join(', ')}.</span>}
          </p>
          <Link href={`/admin/pages/${page.id}`} className="underline underline-offset-4">
            Edit
          </Link>
          <WaitingActions putLive={putLive} discard={discardWaiting} seen={{ id: page.id, version: page.version }} />
        </>
      }
    />
  )
}
