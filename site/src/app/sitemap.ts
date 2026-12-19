import type { MetadataRoute } from '@rsc-kit/core/metadata'
import { connection } from '@rsc-kit/core/request'
import { BLOG, addressOf, listedPages } from '@/site/pages'

// The pages shown now that search engines may list, and /blog when it has a
// post. Asked at each visit, never at build: the pages are in the app's
// database. Relative addresses: the root layout's metadataBase (APP_URL)
// makes them whole.
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  await connection()
  const listed = await listedPages()
  const entries: MetadataRoute.Sitemap = listed.map(({ slug, updatedAt }) => ({ url: addressOf(slug), lastModified: updatedAt }))
  if (listed.some(({ slug }) => slug.startsWith(`${BLOG}/`))) entries.push({ url: `/${BLOG}` })
  return entries
}
