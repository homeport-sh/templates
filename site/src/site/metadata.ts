import type { Metadata } from '@rsc-kit/core/metadata'
import type { Page } from '@/db/schema'
import type { Look } from './settings'
import { addressOf } from './pages'

/**
 * What a page tells search engines and the apps a link is shared in: its
 * title after the site's name, its own share card or the site's, the
 * favicon, and its own address - relative: the root layout's metadataBase
 * (APP_URL) makes it whole.
 */
export function pageMetadata(page: Pick<Page, 'title' | 'description' | 'shareImage' | 'slug'> & { noindex?: boolean }, look: Look): Metadata {
  const description = page.description || undefined
  const image = page.shareImage || look.shareImage
  const images = image ? [image] : undefined
  const named = look.name && page.title !== look.name ? `${page.title} · ${look.name}` : page.title
  return {
    title: named,
    description,
    ...(look.favicon || look.logo ? { icons: { icon: look.favicon || look.logo } } : {}),
    openGraph: {
      type: 'website',
      title: page.title,
      description,
      siteName: look.name || undefined,
      images,
      url: addressOf(page.slug),
    },
    twitter: { card: images ? 'summary_large_image' : 'summary', title: page.title, description, images },
    ...(page.noindex ? { robots: { index: false } } : {}),
  }
}
