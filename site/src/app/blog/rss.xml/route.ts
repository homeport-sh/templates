import { connection } from '@rsc-kit/core/request'
import { env } from '@/env'
import { posts } from '@/site/blog'
import { addressOf } from '@/site/pages'
import { siteSettings } from '@/site/settings'

// The newest posts as RSS 2.0, for feed readers. Asked at each visit, never
// at build: the posts are in the app's database.

const escape = (text: string) => text.replace(/[<>&'"]/g, (c) => `&#${c.charCodeAt(0)};`)

export async function GET(request: Request) {
  await connection()
  const base = env.APP_URL ?? new URL(request.url).origin
  const [{ posts: list }, look] = await Promise.all([posts(1, 20), siteSettings()])
  const name = look.name || env.SITE_TITLE
  const items = list.map((post) => {
    const link = new URL(addressOf(post.slug), base).href
    return [
      '<item>',
      `<title>${escape(post.title)}</title>`,
      `<link>${link}</link>`,
      `<guid>${link}</guid>`,
      `<pubDate>${new Date(post.date).toUTCString()}</pubDate>`,
      post.description ? `<description>${escape(post.description)}</description>` : '',
      '</item>',
    ].join('')
  })
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0"><channel>',
    `<title>${escape(name)}</title>`,
    `<link>${new URL('/blog', base).href}</link>`,
    `<description>${escape(env.SITE_TAGLINE || name)}</description>`,
    ...items,
    '</channel></rss>',
  ].join('\n')
  return new Response(xml, { headers: { 'content-type': 'application/rss+xml; charset=utf-8' } })
}
