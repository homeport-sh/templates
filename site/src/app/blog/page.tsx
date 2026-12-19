import type { Metadata } from '@rsc-kit/core/metadata'
import { notFound } from '@rsc-kit/core/not-found'
import { dated, PER_PAGE, posts } from '@/site/blog'
import { SiteFrame, SiteStyles } from '@/site/look'
import { pageMetadata } from '@/site/metadata'
import { addressOf } from '@/site/pages'
import { siteSettings } from '@/site/settings'

// The posts: the pages under blog/, newest first. Kept as the pages are
// (src/app/[...path]); a post saved, or one whose date came, drops it.
export const revalidate = 3600
export const prerender = false

type Props = { searchParams: Promise<URLSearchParams> }

/** ?page=2, or 1. */
async function pageOf(searchParams: Props['searchParams']) {
  const page = Number((await searchParams).get('page') ?? '1')
  return Number.isInteger(page) && page >= 1 ? page : 1
}

export async function generateMetadata(): Promise<Metadata> {
  return pageMetadata({ title: 'Blog', description: '', shareImage: '', slug: 'blog' }, await siteSettings())
}

export default async function Blog({ searchParams }: Props) {
  const page = await pageOf(searchParams)
  const [{ posts: list, more }, look] = await Promise.all([posts(page, PER_PAGE), siteSettings()])
  if (list.length === 0 && page > 1) notFound()
  const to = (n: number) => (n === 1 ? '/blog' : `/blog?page=${n}`)
  return (
    <SiteFrame look={look}>
      <SiteStyles look={look} />
      <header className="mx-auto w-full max-w-3xl px-5 pt-20 pb-6">
        <h1 className="font-display text-5xl leading-[1.05] sm:text-6xl">Blog</h1>
      </header>
      <ol className="mx-auto grid w-full max-w-3xl gap-10 px-5 py-8">
        {list.map((post) => (
          <li key={post.slug}>
            <time dateTime={post.date} className="text-sm text-muted-foreground">
              {dated(post.date)}
            </time>
            <h2 className="mt-1 font-display text-3xl text-balance">
              <a href={addressOf(post.slug)} className="underline-offset-4 hover:underline">
                {post.title}
              </a>
            </h2>
            {post.description && <p className="mt-2 leading-relaxed text-pretty text-muted-foreground">{post.description}</p>}
          </li>
        ))}
        {list.length === 0 && <li className="text-muted-foreground">Nothing here yet.</li>}
      </ol>
      <nav className="mx-auto flex w-full max-w-3xl justify-between gap-4 px-5 text-sm">
        {page > 1 ? (
          <a href={to(page - 1)} className="underline underline-offset-4">
            Newer
          </a>
        ) : (
          <span />
        )}
        {more ? (
          <a href={to(page + 1)} className="underline underline-offset-4">
            Older
          </a>
        ) : (
          <a href="/blog/rss.xml" className="text-muted-foreground underline underline-offset-4">
            RSS
          </a>
        )}
      </nav>
    </SiteFrame>
  )
}
