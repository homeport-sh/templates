import { Suspense } from 'react'
import { headers } from '@rsc-kit/core/request'
import Link from '@rsc-kit/core/Link'
import { CopyAddress } from '@/admin/copy-address'
import { env } from '@/env'
import { siteSettings } from '@/site/settings'
import { hasBucket } from '@/site/storage'

/** Where someone connects their own AI app to the site (src/mcp). */
export default function ConnectPage() {
  return (
    <div className="mx-auto grid w-full max-w-2xl gap-8 p-6">
      <header>
        <h1 className="text-2xl font-semibold">Connect your AI</h1>
        <p className="text-muted-foreground">Tell Claude what you want, and it builds your pages, writes the text and changes the look. Nothing goes on your site until you press Put live.</p>
      </header>
      <Suspense fallback={<p className="text-muted-foreground">Loading…</p>}>
        <Ways />
      </Suspense>
    </div>
  )
}

/** Claude's own page for adding a connector, with this site filled in. The person confirms it there. */
export function claudeLink(name: string, address: string): string {
  const link = new URL('https://claude.ai/customize/connectors')
  link.search = new URLSearchParams({ modal: 'add-custom-connector', connectorName: name, connectorUrl: address }).toString()
  return link.href
}

async function Ways() {
  // The request first: a new site is built before it has its tables.
  const asked = await headers()
  const look = await siteSettings()
  const address = new URL('/mcp', env.APP_URL ?? `https://${asked.get('host')}`).href
  return (
    <>
      <section className="grid gap-4">
        <h2 className="text-lg font-medium">Claude</h2>
        <a href={claudeLink(look.name || env.SITE_TITLE || 'My site', address)} target="_blank" rel="noreferrer" className="w-fit rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">
          Connect Claude
        </a>
        <ol className="grid list-decimal gap-2 pl-5 text-sm text-muted-foreground">
          <li>Claude opens with your site filled in. It says it hasn’t checked this connector: it says that for every site’s own address. Check that the address is yours, then continue.</li>
          <li>Sign in to homeport if asked, and press Allow.</li>
          <li>Start a new chat and say what you want: “Build an About page for my bakery, with a warm look.”</li>
        </ol>
        <p className="text-sm text-muted-foreground">A free Claude account can have one connector of this kind.</p>
      </section>
      <section className="grid gap-3">
        <h2 className="text-lg font-medium">ChatGPT and others</h2>
        <p className="text-sm text-muted-foreground">Add this address as a connector in your AI app, if your plan there allows it.</p>
        <CopyAddress address={address} />
      </section>
      <section className="grid gap-2 text-sm text-muted-foreground">
        <h2 className="text-lg font-medium text-foreground">What it can do</h2>
        <p>It can read your pages, make new ones, and change text, blocks, the menu and the look. It can’t put anything live, delete anything, or read your messages and sign-ups.</p>
        {hasBucket() ? (
          <p>
            To use your own photos, add them under <Link href="/admin/images" className="underline underline-offset-4">Images</Link> first. Claude can’t send a picture from the chat to your site.
          </p>
        ) : (
          <p>Your site has no storage for pictures yet. Add public storage on this app’s Storage tab in homeport.</p>
        )}
        <p>To stop it, open this app’s Settings in homeport and press Disconnect under AI apps.</p>
      </section>
    </>
  )
}
