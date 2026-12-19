// The whole app as it is deployed, without a port or a browser, against a
// real Postgres: TEST_DATABASE_URL, or site_test on localhost
// (createdb site_test). Its tables are dropped first.
import { beforeAll, describe, expect, test } from 'bun:test'
import { join as path } from 'node:path'
import { SQL } from 'bun'
import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { installVersionSource } from '@rsc-kit/core/changed'
import { createTestApp } from '@rsc-kit/core/testing'
import { blocks, check, specs } from '../src/blocks'
import { drawingKey } from '../src/blocks/spec'
import { dropDraft, keepDraft, readDraft } from '../src/editor/draft'
import { fitted } from '../src/editor/shrink'
import { href, imageSrc } from '../src/lib/href'
import { deleteImage } from '../src/site/images'
import { pageMetadata } from '../src/site/metadata'
import { DEFAULTS, safeCss, saveSettings, siteSettings, themeCss, type Look } from '../src/site/settings'
import { bucketOf } from '../src/site/storage'
import { layouts } from '../src/site/layouts'
import { copyPage, createPage, deletePage, savePage, slugRefusal, statusOf } from '../src/site/pages'
import { runSchedule } from '../src/site/schedule'
import { join } from '../src/site/signups'
import { versions } from '../src/versions'
import { homeportUser, strangerUser } from './homeport-user'

let app: Awaited<ReturnType<typeof createTestApp>>
const url = process.env.DATABASE_URL!
const db = new SQL({ url, max: 1 })

/** `./app migrate`, from the build: what homeport runs before a release. */
async function migrate() {
  const run = Bun.spawn(['bun', path(process.cwd(), '.output/server/commands.mjs'), 'migrate'], {
    env: process.env,
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const [out, err, code] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text(), run.exited])
  return { out, err, code }
}

/** What homeport's edge adds to a team member's request to /admin. */
const signedIn = (token = homeportUser()) => ({ 'homeport-user': token })

const hero = (heading: string) => [{ type: 'hero', props: { id: 'hero-1', eyebrow: '', heading, lead: '', align: 'left' } }]
const draft = (slug: string, heading: string, published = true) => ({ slug, title: heading, description: '', shareImage: '', css: '', published, content: hero(heading) })
/** Sends a page's first form as a browser without JavaScript does, and gives back the page it answers with. */
async function send(page: string, typed: Record<string, string>) {
  const html = await app.markup(page)
  const form = html.slice(html.indexOf('<form'), html.indexOf('</form>'))
  const body = new FormData()
  for (const [, name, value = ''] of form.matchAll(/<input type="hidden" name="([^"]+)"(?: value="([^"]*)")?/g)) {
    body.append(name, value.replaceAll('&quot;', '"').replaceAll('&amp;', '&'))
  }
  for (const [name, value] of Object.entries(typed)) body.append(name, value)
  return await (await app.fetch(page, { method: 'POST', body })).text()
}
const signUp = (page: string, email: string) => send(page, { email })

/** A moment this far from now. */
const at = (ms: number) => new Date(Date.now() + ms)

const owner = { id: 'u-1', name: 'Ada', email: 'ada@example.com', roles: ['owner'] }
const member = { ...owner, id: 'u-2', roles: ['member'] }
async function made(slug: string, heading: string, published = true) {
  const result = await createPage(draft(slug, heading, published))
  if (!('page' in result)) throw new Error(result.refused)
  return result.page
}

beforeAll(async () => {
  if (!new URL(url).pathname.endsWith('_test')) throw new Error(`refusing to empty ${new URL(url).pathname}: not a _test database`)
  await db.unsafe('drop schema if exists public cascade; create schema public').simple()
  app = await createTestApp()
  installVersionSource(versions)
}, 120_000)

describe('migrate', () => {
  test('makes the tables and one home page; a second run changes nothing', async () => {
    const first = await migrate()
    expect(first.err).toBe('')
    expect(first.code).toBe(0)
    expect((await migrate()).code).toBe(0)

    expect(await db`select slug, title, published from pages`).toEqual([{ slug: 'home', title: 'Acme Rockets', published: true }])
  })
})

describe('a page', () => {
  test('home is drawn at /, with its title, description and form', async () => {
    const res = await app.fetch('/')
    expect(res.status).toBe(200)
    const html = await res.text()
    expect(html).toContain('<title>Acme Rockets</title>')
    expect(html).toContain('content="Small rockets, launched weekly."')
    const markup = await app.markup('/')
    expect(markup).toContain('Acme Rockets</h1>')
    expect(markup).toContain('name="email"')
    expect(markup).toContain('name="homepage"') // the bot trap
  })

  test('is one copy for everyone, kept by the edge and named so a save can drop it', async () => {
    const res = await app.fetch('/')
    expect(res.headers.get('cache-control')).toContain('s-maxage=3600')
    expect(res.headers.get('set-cookie')).toBeNull()
  })

  test('sends no editor code', async () => {
    const html = await (await app.fetch('/')).text()
    const scripts = [...html.matchAll(/\/assets\/[\w.-]+\.js/g)].map(([src]) => src)
    expect(scripts.length).toBeGreaterThan(0)
    for (const src of new Set(scripts)) expect(await (await app.fetch(src)).text()).not.toMatch(/DraggableComponent|puck-/i)
  })

  test('an address with no page, a draft, /home and junk are all a 404', async () => {
    await made('hidden', 'Not yet', false)
    for (const at of ['/nothing', '/hidden', '/home', '/Not%20A%20Page', '/a/%2e%2e/b']) {
      const res = await app.fetch(at)
      // kept for a moment, so a scanner's tries don't each reach the app
      expect([at, res.status, res.headers.get('cache-control')]).toEqual([at, 404, expect.stringContaining('s-maxage=')])
    }
  })

  test('a save is on the site at once, and a moved page leaves its old address', async () => {
    const page = await made('about/team', 'Before')
    expect(await app.markup('/about/team')).toContain('Before')

    const saved = await savePage(page.id, page.version, draft('about/us', 'After'), owner)
    expect(saved).toMatchObject({ page: { version: 2 } })
    expect(await app.markup('/about/us')).toContain('After')
    expect((await app.fetch('/about/team')).status).toBe(404)

    await deletePage(page.id)
    expect((await app.fetch('/about/us')).status).toBe(404)
  })

  test('a save over a newer version, or onto a taken address, is refused', async () => {
    const page = await made('one', 'One')
    await made('two', 'Two')
    expect(await savePage(page.id, 0, draft('one', 'Stale'), owner)).toMatchObject({ refused: expect.stringContaining('saved somewhere else') })
    expect(await savePage(page.id, 1, draft('two', 'One'), owner)).toMatchObject({ field: 'slug' })
    expect(await createPage(draft('two', 'Again'))).toMatchObject({ field: 'slug' })
    expect(await app.markup('/one')).toContain('One')
  })

  test('cannot take an address the app uses', () => {
    for (const slug of ['admin', 'admin/x', 'api/x', '', '/x', 'x/', 'A', 'x//y', '../x']) expect([slug, slugRefusal(slug) !== null]).toEqual([slug, true])
    for (const slug of ['home', 'administration', 'a-1/b', 'login']) expect([slug, slugRefusal(slug)]).toEqual([slug, null])
  })
})

describe('the admin', () => {
  const pages = async () => {
    const [{ id }] = await db`select id from pages limit 1`
    return ['/admin', '/admin/pages', '/admin/signups', '/admin/messages', '/admin/pages/new', `/admin/pages/${id}`, '/admin/signups/export', '/admin/messages/export', '/admin/settings']
  }

  test('is closed without homeport saying who it is, on every page', async () => {
    for (const at of await pages()) {
      const res = await app.fetch(at, { redirect: 'manual' })
      expect([at, res.status]).toEqual([at, 401])
      expect(await res.text()).not.toContain('Sign-ups')
    }
  })

  test('is closed to a token homeport did not sign, an old one, or junk', async () => {
    const past = Math.floor(Date.now() / 1000) - 1
    const forged = homeportUser().split('.')
    for (const token of [
      strangerUser(),
      homeportUser({ exp: past }),
      homeportUser({}, { alg: 'none' }),
      `${forged[0]}.${Buffer.from('{"sub":"x","exp":9999999999}').toString('base64url')}.${forged[2]}`,
      'not.a.token',
      '',
    ]) {
      const res = await app.fetch('/admin/pages', { headers: signedIn(token), redirect: 'manual' })
      expect([token, res.status]).toEqual([token, 401])
    }
  })

  test("opens for the app's team: the lists, a new page, the editor, the export", async () => {
    const [{ id }] = await db`select id from pages where slug = 'home'`
    for (const headers of [signedIn(), signedIn(homeportUser({ roles: ['member'], name: 'Grace' }))]) {
      for (const [at, shows] of [
        ['/admin', 'Sign-ups'],
        ['/admin/pages', 'Acme Rockets'],
        ['/admin/pages/new', 'Start from'],
        [`/admin/pages/${id}`, 'Small rockets'],
        ['/admin/signups/export', 'Email'],
        ['/admin/messages', 'Messages'],
        ['/admin/messages/export', 'Message'],
        ['/admin/settings', 'Custom CSS'],
      ]) {
        const res = await app.fetch(at, { headers })
        expect([at, res.status]).toEqual([at, 200])
        expect(await res.text()).toContain(shows)
      }
    }
    expect((await app.fetch('/admin/pages/nothing', { headers: signedIn() })).status).toBe(404)
  })

  test('there is no sign-in page of its own', async () => {
    expect((await app.fetch('/login')).status).toBe(404)
  })

  test('only the sign-up form is open to strangers', async () => {
    expect((await app.actions()).filter((a) => a.standing === 'public' && a.file.startsWith('src/server')).map((a) => a.name)).toEqual([])
    const probe = await app.anonymous()
    expect(probe.passed).toEqual([])
    expect(probe.errored).toEqual([])
  })
})

describe('blocks', () => {
  test('every one accepts what it starts as, and its fields are its data', () => {
    for (const [type, block] of Object.entries(blocks)) {
      expect(block.schema.parse(block.start)).toEqual(block.start)
      expect([type, Object.keys(block.fields).sort()]).toEqual([type, Object.keys(block.start).sort()])
    }
  })

  test('every layout is made of them', () => {
    for (const { content } of Object.values(layouts)) expect(check(content('Title', 'Line'))).toHaveProperty('content')
  })

  test('what a block does not declare is dropped, and an unknown one refused', () => {
    expect(check([{ type: 'text', props: { id: 'a', heading: 'x', body: '', extra: 1 } }])).toEqual({
      content: [{ type: 'text', props: { id: 'a', heading: 'x', body: '' } }],
    })
    expect(check([{ type: 'constructor', props: { id: 'a' } }])).toEqual({ refused: 'constructor' })
    expect(check([{ type: 'text', props: { id: 'a', heading: 'x'.repeat(121) } }])).toEqual({ refused: 'Text' })
  })

  test("a heading's words to stand out are marked once, where they are; words it doesn't have mark nothing", async () => {
    const draw = (heading: string, highlight: string) =>
      renderToStaticMarkup(blocks.hero.draw({ eyebrow: '', heading, lead: '', align: 'left', highlight } as never) as ReactElement)
    expect(draw('Modern payments for the Caribbean', 'the Caribbean')).toContain(
      '<h1 class="font-display text-5xl leading-[1.05] text-balance sm:text-6xl">Modern payments for <span class="highlight text-primary">the Caribbean</span></h1>',
    )
    expect(draw('Bold, bold words', 'bold')).toContain('Bold, <span class="highlight text-primary">bold</span> words')
    expect(draw('A <b> heading', 'Caribbean')).toContain('>A &lt;b&gt; heading</h1>')
    expect(draw('A heading', '')).not.toContain('highlight')
    // a page saved before the field still reads
    expect(blocks.hero.schema.parse({ eyebrow: '', heading: 'Old', lead: '', align: 'left' })).toMatchObject({ highlight: '' })
  })

  test('a drawing is named by the data, whatever order it is in', () => {
    const spec = specs().text
    expect(drawingKey('text', spec, { body: 'b', heading: 'a', id: '1' })).toBe(drawingKey('text', spec, { id: '2', heading: 'a', body: 'b' }))
    expect(drawingKey('text', spec, { heading: 'a' })).not.toBe(drawingKey('text', spec, { heading: 'b' }))
  })
})

describe('images', () => {
  test('reads the public bucket homeport attaches, by the names it sets', () => {
    const set = {
      AWS_PUBLIC_BUCKET: 'b', AWS_PUBLIC_ENDPOINT: 'https://s3.example', AWS_PUBLIC_DEFAULT_REGION: 'auto',
      AWS_PUBLIC_ACCESS_KEY_ID: 'k', AWS_PUBLIC_SECRET_ACCESS_KEY: 's', AWS_PUBLIC_URL: 'https://files.example/',
    }
    expect(bucketOf(set)).toEqual({ bucket: 'b', endpoint: 'https://s3.example', region: 'auto', accessKeyId: 'k', secretAccessKey: 's', url: 'https://files.example' })
    // a private bucket's names are not where images go: anyone may read them
    expect(bucketOf({ AWS_BUCKET: 'b', AWS_ENDPOINT: 'https://s3.example', AWS_ACCESS_KEY_ID: 'k', AWS_SECRET_ACCESS_KEY: 's', AWS_URL: 'https://x' })).toBeNull()
    expect(bucketOf({ ...set, AWS_PUBLIC_URL: undefined })).toBeNull()
  })

  test('a photo is sent no wider or taller than a screen shows, and a small one as it is', () => {
    expect(fitted(6000, 4000)).toEqual([2400, 1600])
    expect(fitted(3000, 6000)).toEqual([1200, 2400])
    expect(fitted(800, 600)).toEqual([800, 600])
    expect(fitted(9000, 1)).toEqual([2400, 1])
  })

  test('one a page shows is not deleted, and says which page; one no page shows is', async () => {
    const url = 'https://images.example/uploads/cat'
    const [{ id }] = await db`insert into images (url, name) values (${url}, 'cat.webp') returning id`
    const result = await createPage({
      ...draft('cats', 'Our cats', false),
      content: [{ type: 'image', props: { id: 'image-1', src: url, alt: '', caption: '' } }],
    })
    if (!('page' in result)) throw new Error(result.refused)
    await expect(deleteImage(id)).rejects.toThrow('“Our cats” shows this image. Take it off that page first.')
    expect(await db`select 1 from images where id = ${id}`).toHaveLength(1)
    await deletePage(result.page.id)
    await deleteImage(id)
    expect(await db`select 1 from images where id = ${id}`).toHaveLength(0)
    // gone already: nothing to do
    await deleteImage(id)
  })
})

describe('links an editor types', () => {
  test('a browser is never given one it would run', () => {
    for (const bad of ['javascript:alert(1)', ' JavaScript:alert(1)', 'data:text/html,x', '//evil.example', '/\\evil.example', '']) expect([bad, href(bad)]).toEqual([bad, null])
    expect(href('example.com/pricing')).toBe('https://example.com/pricing')
    expect(href('/about')).toBe('/about')
    expect(imageSrc('data:image/svg+xml,x')).toBeNull()
  })
})

describe("the editor's draft", () => {
  /** A browser's localStorage, or one that refuses everything (full, or private browsing). */
  const storage = (refuses = false) => {
    const kept = new Map<string, string>()
    const no = () => {
      throw new Error('QuotaExceededError')
    }
    return {
      kept,
      getItem: (key: string) => (refuses ? no() : (kept.get(key) ?? null)),
      setItem: (key: string, value: string) => (refuses ? no() : void kept.set(key, value)),
      removeItem: (key: string) => (refuses ? no() : void kept.delete(key)),
    }
  }
  const opened = { root: { props: { title: 'Home' } }, content: [] }
  const edited = { root: { props: { title: 'Home' } }, content: hero('Edited, not saved') }

  test('an edit is kept for its page alone, and given back after a reload', () => {
    const store = storage()
    keepDraft(store, 'page-1', 3, edited)
    expect(readDraft(store, 'page-1', opened)).toMatchObject({ version: 3, data: edited })
    expect(readDraft(store, 'page-2', opened)).toBeNull()
  })

  test('is gone once saved, or when it is what the page already is', () => {
    const store = storage()
    keepDraft(store, 'page-1', 3, edited)
    dropDraft(store, 'page-1')
    expect(readDraft(store, 'page-1', opened)).toBeNull()

    keepDraft(store, 'page-1', 3, opened)
    expect(readDraft(store, 'page-1', opened)).toBeNull()
    expect(store.kept.size).toBe(0)
  })

  test('one it cannot read is dropped, and a browser that keeps nothing breaks nothing', () => {
    const store = storage()
    keepDraft(store, 'page-1', 3, edited)
    const [key] = store.kept.keys()
    store.kept.set(key, '{not json')
    expect(readDraft(store, 'page-1', opened)).toBeNull()
    expect(store.kept.has(key)).toBe(false)

    const full = storage(true)
    expect(() => keepDraft(full, 'page-1', 3, edited)).not.toThrow()
    expect(readDraft(full, 'page-1', opened)).toBeNull()
    expect(() => dropDraft(full, 'page-1')).not.toThrow()
  })
})

describe('joining', () => {
  test('keeps an address once, lowercased', async () => {
    await join('  Ada@Example.com ')
    await join('ada@example.com')
    expect(await db`select email from signups`).toEqual([{ email: 'ada@example.com' }])
  })
})

describe('site settings', () => {
  const look = (changes: Partial<Look> = {}): Look => ({ ...DEFAULTS, ...changes })
  const head = (html: string) => html.slice(0, html.indexOf('</head>'))
  const meta = (html: string, key: string) => html.match(new RegExp(`<meta (?:property|name)="${key}" content="([^"]*)"`))?.[1]

  test('none set, the site looks as it always did: no theme, no custom CSS', async () => {
    expect(themeCss(DEFAULTS)).toBe('')
    const html = await (await app.fetch('/')).text()
    expect(html).not.toContain('data-precedence="site"')
  })

  test('accent, font, corners and light or dark become the variables the blocks use', () => {
    const css = themeCss(look({ accent: '#0D9488', font: 'geist', radius: 'large', scheme: 'dark' }))
    expect(css).toContain('--primary:#0d9488')
    expect(css).toContain('--ring:#0d9488')
    // readable on the accent: dark words on a light one, light on a dark one
    expect(css).toContain('--primary-foreground:#fff')
    expect(themeCss(look({ accent: '#fde047' }))).toContain('--primary-foreground:#111')
    expect(css).toContain("--site-font:'Geist Variable'")
    expect(css).toContain('--radius:1rem')
    expect(themeCss(look({ radius: 'square' }))).toContain('--radius:0')
  })

  test('every light or dark choice tells the browser, so light-dark() in custom CSS follows it', async () => {
    const css = await Bun.file(new URL('../src/app/styles.css', import.meta.url)).text()
    const scheme = (choice: string) => css.match(new RegExp(`:root:has\\(\\[data-scheme='${choice}'\\]\\) \\{\\s*color-scheme: ([a-z ]+);`))?.[1]
    expect(scheme('light')).toBe('light')
    expect(scheme('dark')).toBe('dark')
    // left to the visitor: their device decides, light-dark() included
    expect(scheme('system')).toBe('light dark')
  })

  test('custom CSS cannot leave its style tag', () => {
    const typed = 'a{color:red}</style><script>alert(1)</script><STYLE>.x::after{content:"<"}'
    const safe = safeCss(typed)
    expect(safe).not.toContain('<')
    expect(safe).toContain('a{color:red}')
    // a < in a string is still a <: CSS reads \3c as one
    expect(safe).toContain('content:"\\3c "')
  })

  test('only the owner may change the custom CSS; anyone on the team the rest', async () => {
    expect(await saveSettings(look({ css: 'body{color:red}' }), member)).toMatchObject({ refused: expect.stringContaining('owner'), field: 'css' })
    expect(await saveSettings(look({ accent: '#0d9488' }), member)).toMatchObject({ saved: { accent: '#0d9488', css: '' } })
    expect(await saveSettings(look({ accent: '#0d9488', css: 'body{color:red}' }), owner)).toMatchObject({ saved: { css: 'body{color:red}' } })
    // a member saving the rest keeps the owner's CSS as it is
    expect(await saveSettings(look({ accent: '#2563eb', css: 'body{color:red}' }), member)).toMatchObject({ saved: { accent: '#2563eb' } })
  })

  test('refuses an image that is not a full https address, and a colour that is not one', async () => {
    expect(await saveSettings(look({ shareImage: '/card.png' }), owner)).toMatchObject({ field: 'shareImage' })
    expect(await saveSettings(look({ logo: 'javascript:alert(1)' }), owner)).toMatchObject({ field: 'logo' })
    expect(await saveSettings(look({ accent: 'red;}body{display:none' }), owner)).toMatchObject({ field: 'accent' })
  })

  test('a save is on every page at once: theme and custom CSS in <head>, after the stylesheet', async () => {
    await saveSettings(
      look({
        name: 'Acme',
        accent: '#0d9488',
        font: 'inter',
        scheme: 'dark',
        logo: 'https://files.example/uploads/logo.png',
        favicon: 'https://files.example/uploads/icon.png',
        shareImage: 'https://files.example/uploads/card.png',
        css: '.site-hero h1{letter-spacing:-.02em}</style><script>alert(1)</script>',
      }),
      owner,
    )
    const res = await app.fetch('/')
    const html = await res.text()
    const top = head(html)
    expect(top).toContain('data-href="site-theme site-css"')
    expect(top).toContain('--primary:#0d9488')
    expect(top).toContain('.site-hero h1{letter-spacing:-.02em}')
    expect(html).not.toContain('<script>alert(1)')
    // the theme after the app's stylesheet, the custom CSS after the theme
    const sheet = top.search(/<link[^>]+rel="stylesheet"/)
    expect(sheet).toBeGreaterThan(-1)
    expect(top.indexOf('html:root{')).toBeGreaterThan(sheet)
    expect(top.indexOf('.site-hero h1')).toBeGreaterThan(top.indexOf('html:root{'))
    // the page itself in dark, and the logo at the top
    const markup = await app.markup('/')
    expect(markup).toContain('data-scheme="dark"')
    expect(markup).toContain('src="https://files.example/uploads/logo.png"')
    // still one copy for everyone, dropped when the settings change
    expect(res.headers.get('cache-control')).toContain('s-maxage=3600')
    expect(res.headers.get('cache-tag')).toContain('settings')
    // the inline styles are allowed: no nonce on a kept page, and unsafe-inline
    const csp = res.headers.get('content-security-policy') ?? ''
    expect(csp).toMatch(/style-src[^;]*'unsafe-inline'/)
    expect(csp).not.toContain('nonce-')
  })

  test('share card, favicon and site name in the metadata', async () => {
    const html = await (await app.fetch('/')).text()
    expect(meta(html, 'og:title')).toBe('Acme Rockets')
    expect(meta(html, 'og:description')).toBe('Small rockets, launched weekly.')
    expect(meta(html, 'og:site_name')).toBe('Acme')
    expect(meta(html, 'og:image')).toBe('https://files.example/uploads/card.png')
    expect(meta(html, 'twitter:card')).toBe('summary_large_image')
    expect(meta(html, 'twitter:image')).toBe('https://files.example/uploads/card.png')
    expect(html).toMatch(/<link rel="icon" href="https:\/\/files\.example\/uploads\/icon\.png"/)
    // the site's name after a page's own title, never twice
    expect(html).toContain('<title>Acme Rockets · Acme</title>')
    // APP_URL, through the root layout's metadataBase, makes the page's address whole
    expect(meta(html, 'og:url')).toBe('https://acme.example/')
  })

  test("a page's own share image wins over the site's, and the page names its own address", () => {
    const page = { title: 'Pricing', description: 'What it costs', shareImage: 'https://files.example/uploads/pricing.png', slug: 'pricing' }
    const site = look({ name: 'Acme', shareImage: 'https://files.example/uploads/card.png' })
    expect(pageMetadata(page, site)).toMatchObject({
      title: 'Pricing · Acme',
      openGraph: { images: ['https://files.example/uploads/pricing.png'], siteName: 'Acme' },
      twitter: { card: 'summary_large_image', images: ['https://files.example/uploads/pricing.png'] },
    })
    expect(pageMetadata({ ...page, shareImage: '' }, site)).toMatchObject({ openGraph: { images: ['https://files.example/uploads/card.png'] } })
    // no image anywhere: a small card, not a large empty one
    expect(pageMetadata({ ...page, shareImage: '' }, DEFAULTS)).toMatchObject({ title: 'Pricing', twitter: { card: 'summary' } })
    // the page's own address, made whole by the root layout's metadataBase
    expect(pageMetadata(page, site)).toMatchObject({ openGraph: { url: '/pricing' } })
    expect(pageMetadata(page, site)).not.toHaveProperty('metadataBase')
  })

  test('a page saves its share image; one that is not https is refused', async () => {
    const page = await made('launch', 'Launch')
    expect(await savePage(page.id, page.version, { ...draft('launch', 'Launch'), shareImage: 'https://files.example/uploads/launch.png' }, owner)).toMatchObject({
      page: { shareImage: 'https://files.example/uploads/launch.png' },
    })
    expect(meta(await (await app.fetch('/launch')).text(), 'og:image')).toBe('https://files.example/uploads/launch.png')
    expect(await savePage(page.id, 2, { ...draft('launch', 'Launch'), shareImage: 'http://files.example/x.png' }, owner)).toMatchObject({ field: 'shareImage' })
  })

  test("a page's own CSS is on that page only, after the site's, and cannot leave its style tag", async () => {
    const before = await siteSettings()
    await saveSettings({ ...before, css: '.site-wide{color:blue}' }, owner)
    const page = await made('styled', 'Styled')
    expect(await savePage(page.id, page.version, { ...draft('styled', 'Styled'), css: '.site-hero{color:red}</style><script>x</script>' }, owner)).toMatchObject({
      page: { css: '.site-hero{color:red}</style><script>x</script>' },
    })
    const html = await (await app.fetch('/styled')).text()
    expect(html).toContain('.site-hero{color:red}\\3c /style>')
    expect(html).not.toContain('<script>x</script>')
    // last, so it wins over the site's
    expect(html.indexOf('.site-hero{color:red}')).toBeGreaterThan(html.indexOf('.site-wide{color:blue}'))
    expect(await (await app.fetch('/')).text()).not.toContain('.site-hero{color:red}')
    await saveSettings(before, owner)
  })

  test("only the owner changes a page's CSS; a member still saves the rest", async () => {
    const page = await made('owned', 'Owned')
    expect(await savePage(page.id, page.version, { ...draft('owned', 'Owned'), css: 'body{color:red}' }, member)).toMatchObject({ field: 'css' })
    const kept = await savePage(page.id, page.version, { ...draft('owned', 'Owned'), css: 'body{color:red}' }, owner)
    if (!('page' in kept)) throw new Error(kept.refused)
    expect(await savePage(page.id, kept.page.version, { ...draft('owned', 'Renamed'), css: 'body{color:red}' }, member)).toMatchObject({ page: { title: 'Renamed' } })
  })

  test("a sign-up block thanks in its own words; one saved before the field keeps the usual words", async () => {
    // saved before the field was there: no done, and it still checks
    expect(check([{ type: 'signup', props: { id: 's', heading: 'Join', note: '' } }])).toEqual({
      content: [{ type: 'signup', props: { id: 's', heading: 'Join', note: '', done: '' } }],
    })
    const own = 'Thanks - see you at launch, from Ventorva.'
    const result = await createPage({
      ...draft('thanks', 'Thanks'),
      content: [{ type: 'signup', props: { id: 's', heading: 'Join', note: '', done: own } }],
    })
    if (!('page' in result)) throw new Error(result.refused)
    expect(await signUp('/thanks', 'grace@example.com')).toContain(own)
    expect(await signUp('/', 'linus@example.com')).toContain('on the list. We')
    await deletePage(result.page.id)
  })

  test('every block is wrapped in a class of its own, to style it by', async () => {
    const markup = await app.markup('/')
    for (const type of ['hero', 'signup']) expect(markup).toContain(`class="site-${type}"`)
  })

  test('an image the settings or a page card use is not deleted', async () => {
    const logo = 'https://files.example/uploads/logo.png'
    const card = 'https://files.example/uploads/launch.png'
    const [{ id: logoId }] = await db`insert into images (url, name) values (${logo}, 'logo.png') returning id`
    const [{ id: cardId }] = await db`insert into images (url, name) values (${card}, 'launch.png') returning id`
    await expect(deleteImage(logoId)).rejects.toThrow('The site settings use this image')
    await expect(deleteImage(cardId)).rejects.toThrow('“Launch” shows this image')
    await saveSettings(DEFAULTS, owner)
    await deleteImage(logoId)
    expect(await db`select 1 from images where id = ${logoId}`).toHaveLength(0)
  })
})

describe('publishing on a date', () => {
  const dated = (slug: string, publishAt: Date | null, unpublishAt: Date | null = null) => ({ ...draft(slug, slug), publishAt, unpublishAt })

  test('a page is shown only between its dates', async () => {
    const pages = await Promise.all([
      createPage(dated('dates/past', at(-60_000))),
      createPage(dated('dates/future', at(3_600_000))),
      createPage(dated('dates/ended', at(-60_000), at(-1_000))),
      createPage(dated('dates/ending', null, at(3_600_000))),
    ])
    for (const page of pages) if (!('page' in page)) throw new Error(page.refused)
    const status = async (path: string) => [path, (await app.fetch(path)).status]
    expect(await Promise.all(['/dates/past', '/dates/future', '/dates/ended', '/dates/ending'].map(status))).toEqual([
      ['/dates/past', 200],
      ['/dates/future', 404],
      ['/dates/ended', 404],
      ['/dates/ending', 200],
    ])
  })

  test('an end before the start is refused', async () => {
    expect(await createPage(dated('dates/backwards', at(60_000), at(1_000)))).toMatchObject({ field: 'unpublishAt' })
  })

  test("the drain shows a page whose date came, with no save, and tells homeport the next date", async () => {
    await runSchedule({ log: () => {} }) // up to now: what the tests before made
    const soon = await createPage(dated('dates/soon', at(1_500)))
    if (!('page' in soon)) throw new Error(soon.refused)
    const later = at(7_200_000)
    await createPage(dated('dates/later', later))
    expect((await app.fetch('/dates/soon')).status).toBe(404)

    const lines: string[] = []
    let counts = await runSchedule({ log: (line) => lines.push(line) })
    expect(counts.processed).toBe(0)
    expect(counts.nextDue).toBe(Math.floor(soon.page.publishAt!.getTime() / 1000))

    await Bun.sleep(1_600)
    counts = await runSchedule({ log: (line) => lines.push(line) })
    expect(counts).toMatchObject({ processed: 1, failed: 0, waiting: 0 })
    expect(lines.at(-1)).toMatch(/^homeport-queue: processed=1 failed=0 waiting=0 next_due=\d+$/)
    expect(await app.markup('/dates/soon')).toContain('dates/soon')
    // the page ending in an hour (the first test) comes before the one starting in two
    expect(counts.nextDue).toBeLessThan(Math.floor(later.getTime() / 1000))

    // each date is acted on once
    expect((await runSchedule({ log: () => {} })).processed).toBe(0)
  })

  test('the admin says which pages show, wait for their date, have ended, or are drafts', () => {
    const page = { published: true, publishAt: null, unpublishAt: null }
    expect(statusOf(page)).toBe('Live')
    expect(statusOf({ ...page, publishAt: at(60_000) })).toBe('Scheduled')
    expect(statusOf({ ...page, unpublishAt: at(-60_000) })).toBe('Ended')
    expect(statusOf({ ...page, published: false, publishAt: at(60_000) })).toBe('Draft')
  })

  test('a page can ask search engines to leave it out', () => {
    const page = { slug: 'secret', title: 'Secret', description: '', shareImage: '', noindex: true }
    expect(pageMetadata(page, DEFAULTS)).toMatchObject({ robots: { index: false } })
    expect(pageMetadata({ ...page, noindex: false }, DEFAULTS)).not.toHaveProperty('robots')
  })

  test('homeport drains the schedule on demand', async () => {
    const yaml = await Bun.file('homeport.yaml').text()
    expect(yaml).toMatch(/^queue:\n {2}drain: queue:drain$/m)
  })
})

describe('duplicating a page', () => {
  test('copies its blocks and looks as an unpublished draft at a new address, without its dates', async () => {
    const result = await createPage({ ...draft('layouts/launch', 'Launch'), css: '.x{color:red}', noindex: true, publishAt: new Date(Date.now() + 60_000) })
    if (!('page' in result)) throw new Error(result.refused)
    const copy = await copyPage(result.page.id, { title: 'Launch two', slug: 'launch-two' })
    if (!('page' in copy)) throw new Error(copy.refused)
    expect(copy.page).toMatchObject({ title: 'Launch two', slug: 'launch-two', published: false, publishAt: null, unpublishAt: null, css: '.x{color:red}', noindex: true })
    expect(copy.page.content).toEqual(result.page.content)
    expect(copy.page.id).not.toBe(result.page.id)
  })

  test('refuses a taken or bad address, and a page that is gone', async () => {
    const [page] = await db`select id from pages where slug = 'layouts/launch'`
    expect(await copyPage(page.id, { title: 'Again', slug: 'launch-two' })).toMatchObject({ field: 'slug' })
    expect(await copyPage(page.id, { title: 'Again', slug: 'admin' })).toMatchObject({ field: 'slug' })
    expect(await copyPage('00000000-0000-0000-0000-000000000000', { title: 'Again', slug: 'fresh' })).toMatchObject({ refused: expect.stringContaining('deleted') })
  })
})

describe('the blog', () => {
  // posts are the pages under blog/, dated by when they start showing
  const post = (n: number, extra: object = {}) => createPage({ ...draft(`blog/post-${n}`, `Post ${n}`), publishAt: new Date(Date.UTC(2026, 0, n)), ...extra })

  beforeAll(async () => {
    for (let n = 1; n <= 11; n++) await post(n)
    await post(20, { published: false })
    await post(21, { publishAt: at(3_600_000) })
    await post(22, { publishAt: null, unpublishAt: at(-1_000) })
    await post(23, { noindex: true, publishAt: new Date(Date.UTC(2025, 0, 1)) })
    await createPage(draft('not-a-post', 'Not a post'))
  })

  const listed = (html: string) => [...html.matchAll(/href="\/(blog\/post-\d+)"/g)].map(([, slug]) => slug)

  test('/blog lists the posts that show, newest first, ten to a page', async () => {
    expect(listed(await app.markup('/blog'))).toEqual(['blog/post-11', 'blog/post-10', 'blog/post-9', 'blog/post-8', 'blog/post-7', 'blog/post-6', 'blog/post-5', 'blog/post-4', 'blog/post-3', 'blog/post-2'])
    const second = await app.markup('/blog?page=2')
    expect(listed(second)).toEqual(['blog/post-1', 'blog/post-23'])
    expect(second).toContain('href="/blog"')
    expect((await app.fetch('/blog?page=9')).status).toBe(404)
  })

  test('a post that starts showing joins the list when the schedule drains, with no save', async () => {
    const soon = await createPage({ ...draft('blog/post-30', 'Post 30'), publishAt: at(1_500) })
    if (!('page' in soon)) throw new Error(soon.refused)
    expect(listed(await app.markup('/blog'))).not.toContain('blog/post-30')
    await Bun.sleep(1_600)
    await runSchedule({ log: () => {} })
    expect(listed(await app.markup('/blog'))[0]).toBe('blog/post-30')
  })

  test('/blog itself is the list, not a page', () => {
    expect(slugRefusal('blog')).toContain('/blog')
    expect(slugRefusal('blog/hello')).toBeNull()
  })

  test('the feed has the posts that show, with absolute links', async () => {
    const response = await app.fetch('/blog/rss.xml')
    expect(response.headers.get('content-type')).toContain('xml')
    const xml = await response.text()
    expect(xml).toContain('<link>https://acme.example/blog/post-11</link>')
    expect(xml).toContain('<title>Post 11</title>')
    expect(xml).not.toContain('post-20<')
    expect(xml).not.toContain('post-21<')
  })

  test('the sitemap lists the pages that show and may be listed', async () => {
    const xml = await (await app.fetch('/sitemap.xml')).text()
    expect(xml).toContain('<loc>https://acme.example/blog/post-11</loc>')
    expect(xml).toContain('<loc>https://acme.example/blog</loc>')
    expect(xml).toContain('<loc>https://acme.example/not-a-post</loc>')
    for (const hidden of ['post-20', 'post-21', 'post-22', 'post-23']) expect(xml).not.toContain(`/blog/${hidden}<`)
  })
})

describe('the contact form', () => {
  const contact = (done = '') => [{ type: 'contact', props: { id: 'c', heading: 'Write to us', note: '', done } }]

  test('keeps what a visitor sends, for the admin to read', async () => {
    const result = await createPage({ ...draft('contact', 'Contact'), content: contact() })
    if (!('page' in result)) throw new Error(result.refused)
    const answer = await send('/contact', { name: 'Grace', email: 'Grace@Example.com', message: 'Do you ship to the moon?' })
    expect(answer).toContain('we will reply')
    const [kept] = await db`select name, email, message from messages where message = 'Do you ship to the moon?'`
    expect(kept).toEqual({ name: 'Grace', email: 'grace@example.com', message: 'Do you ship to the moon?' })
    const list = await (await app.fetch('/admin/messages', { headers: signedIn() })).text()
    expect(list).toContain('Do you ship to the moon?')
  })

  test('says its own thanks when the block has one', async () => {
    const result = await createPage({ ...draft('contact-own', 'Contact'), content: contact('Got it, Ada answers on Mondays.') })
    if (!('page' in result)) throw new Error(result.refused)
    expect(await send('/contact-own', { name: 'Linus', email: 'linus@example.com', message: 'Hello' })).toContain('Ada answers on Mondays')
  })

  test('refuses an empty message or a bad email, and keeps nothing', async () => {
    const [{ count: before }] = await db`select count(*)::int as count from messages`
    await send('/contact', { name: 'X', email: 'not an email', message: 'Hi' })
    await send('/contact', { name: 'X', email: 'x@example.com', message: '' })
    const [{ count: after }] = await db`select count(*)::int as count from messages`
    expect(after).toBe(before)
  })
})
