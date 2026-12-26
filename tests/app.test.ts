// The whole app as it is deployed, without a port or a browser, against a
// real Postgres: TEST_DATABASE_URL, or site_test on localhost
// (createdb site_test). Its tables are dropped first.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { join as path } from 'node:path'
import { SQL } from 'bun'
import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { installVersionSource } from '@rsc-kit/core/changed'
import { createTestApp } from '@rsc-kit/core/testing'
import { blocks, check, specs } from '../src/blocks'
import { drawingKey, toEdit } from '../src/blocks/spec'
import { notices } from './preload'
import { dropDraft, keepDraft, readDraft } from '../src/editor/draft'
import { fitted } from '../src/editor/shrink'
import { href, imageSrc } from '../src/lib/href'
import { deleteImage } from '../src/site/images'
import { pageMetadata } from '../src/site/metadata'
import { DEFAULTS, lookNow, safeCss, saveSettings, siteSettings, themeCss, VERSIONS_KEPT, type Look } from '../src/site/settings'
import { bucketOf, keepPicture } from '../src/site/storage'
import { layouts } from '../src/site/layouts'
import { isPublicAddress, pictureFrom, type Net } from '../src/site/picture-from'
import { copyPage, createPage, deletePage, savePage, slugRefusal, statusOf } from '../src/site/pages'
import { runSchedule } from '../src/site/schedule'
import { bringBack, discardWaiting, earlierVersion, earlierVersions, keepForLater, putLive, waitingFor } from '../src/site/waiting'
import { bringLookBack, discardLook, earlierLook, earlierLooks, keepLookForLater, putLookLive, waitingLook } from '../src/site/waiting-look'
import { join } from '../src/site/signups'
import { versions } from '../src/versions'
import { homeportUser, strangerUser } from './homeport-user'

let app: Awaited<ReturnType<typeof createTestApp>>
const url = process.env.DATABASE_URL!
const db = new SQL({ url, max: 1 })

/** `./app migrate`, from the build: what homeport runs before a release. */
async function migrate(env: Record<string, string | undefined> = {}) {
  const run = Bun.spawn(['bun', path(process.cwd(), '.output/server/commands.mjs'), 'migrate'], {
    env: { ...process.env, ...env },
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
/** Saves the settings as someone who just opened them. */
const setLook = async (typed: Look, by: typeof owner) => saveSettings((await lookNow()).version, typed, by)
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

describe('what a site starts as', () => {
  // beside the tests' own database, one made for this alone
  const name = `${new URL(url).pathname.slice(1)}_business`
  const at = Object.assign(new URL(url), { pathname: `/${name}` }).href
  let site: SQL
  beforeAll(async () => {
    await db.unsafe(`drop database if exists "${name}"`)
    await db.unsafe(`create database "${name}"`)
    site = new SQL({ url: at, max: 1 })
  })
  afterAll(async () => {
    await site.close()
    await db.unsafe(`drop database if exists "${name}"`)
  })

  test('a business: a home and a contact page, with a menu to both, made once only', async () => {
    const business = { DATABASE_URL: at, SITE_LAYOUT: undefined, SITE_TAGLINE: undefined }
    expect(await migrate(business)).toMatchObject({ code: 0, err: '' })
    const made = await site`select id, slug, title, description, published, content from pages order by slug desc`
    expect(made.map(({ slug, title, published }: { slug: string; title: string; published: boolean }) => [slug, title, published])).toEqual([
      ['home', 'Acme Rockets', true],
      ['contact', 'Contact', true],
    ])
    const [home, contact] = made
    for (const page of made) expect(check(page.content)).toEqual({ content: page.content })
    expect(home.content.map(({ type }: { type: string }) => type)).toEqual(['hero', 'button', 'features', 'questions'])
    expect(home.content[1].props.link).toBe('/contact')
    expect(contact.content.map(({ type }: { type: string }) => type)).toEqual(['hero', 'contact'])
    // the prompts are for the owner: a search engine is never given one
    expect([home.description, contact.description]).toEqual(['', ''])
    expect(await site`select name, menu, footer_text from settings`).toEqual([
      { name: 'Acme Rockets', footer_text: '', menu: [{ label: 'Home', to: home.id }, { label: 'Contact', to: contact.id }] },
    ])

    // an owner who deletes them doesn't get them back on the next release
    await site`delete from pages`
    await site`delete from settings`
    expect((await migrate(business)).code).toBe(0)
    expect(await site`select (select count(*) from pages) + (select count(*) from settings) as n`).toEqual([{ n: '0' }])
  })

  test('New app offers every one of them, the business first', async () => {
    const { template } = Bun.YAML.parse(await Bun.file('homeport.yaml').text()) as { template: { ask: { name: string; options?: { value: string; label: string }[] }[] } }
    const options = template.ask.find(({ name }) => name === 'SITE_LAYOUT')?.options ?? []
    expect(options).toEqual(Object.entries(layouts).map(([value, { label }]) => ({ value, label })))
    expect(options[0].value).toBe('business')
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
    return ['/admin', '/admin/pages', '/admin/signups', '/admin/messages', '/admin/pages/new', `/admin/pages/${id}`, '/admin/signups/export', '/admin/messages/export', '/admin/settings', '/admin/connect']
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
        ['/admin/connect', 'Connect Claude'],
      ]) {
        const res = await app.fetch(at, { headers })
        expect([at, res.status]).toEqual([at, 200])
        expect(await res.text()).toContain(shows)
      }
    }
    expect((await app.fetch('/admin/pages/nothing', { headers: signedIn() })).status).toBe(404)
  })

  test('a page added later starts blank until another start is picked', async () => {
    const html = await (await app.fetch('/admin/pages/new', { headers: signedIn() })).text()
    const picked = html.slice(html.indexOf('Start from')).match(/<input[^>]*name="layout"[^>]*>/)?.[0] ?? html.slice(html.indexOf('Start from'), html.indexOf('Start from') + 1500)
    expect(picked).toContain('value="blank"')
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

  const drawn = (type: string, props: Record<string, unknown>) =>
    renderToStaticMarkup(blocks[type].draw(blocks[type].schema.parse({ ...blocks[type].start, ...props }) as never) as ReactElement)
  const refuses = (type: string, props: Record<string, unknown>) => check([{ type, props: { ...blocks[type].start, ...props, id: 'a' } }])

  test('prices: a plan has its price, what is included line by line, and a button; an empty part draws nothing', () => {
    const plan = { name: 'Check-up', price: '$40', note: 'per visit', included: 'Cleaning\n\n X-ray ', label: 'Book', link: '/contact' }
    const html = drawn('prices', { heading: 'Prices', plans: [plan, { ...plan, note: '', included: '', label: '' }] })
    const [first, second] = html.split('</li><li class="flex').slice(0, 2)
    for (const shown of ['Check-up', '$40', 'per visit', 'Cleaning', 'X-ray', 'href="/contact"']) expect(first).toContain(shown)
    expect(first.match(/<li>/g)).toHaveLength(2) // the empty line is no line
    for (const gone of ['per visit', '<ul class="mt', '<a ']) expect(second).not.toContain(gone)
    expect(drawn('prices', { heading: '', plans: [] })).not.toContain('<h2')
    expect(refuses('prices', { plans: Array.from({ length: 5 }, () => plan) })).toEqual({ refused: 'Prices' })
    expect(drawn('prices', { plans: [{ ...plan, link: 'javascript:alert(1)' }] })).not.toContain('javascript:')
  })

  test('questions open and close without JavaScript, each on its own', () => {
    const html = drawn('questions', { heading: 'Asked often', items: [{ question: 'Do you take walk-ins?', answer: 'Yes.\nBefore noon.' }, { question: 'Parking?', answer: '' }] })
    expect(html.match(/<details/g)).toHaveLength(2)
    expect(html).toMatch(/<summary[^>]*>Do you take walk-ins\?/)
    expect(html).toContain('Yes.\nBefore noon.')
    expect(html).not.toContain('<script')
    expect(drawn('questions', { heading: '', items: [] })).not.toContain('<h2')
    expect(refuses('questions', { items: Array.from({ length: 25 }, () => ({ question: 'a', answer: 'b' })) })).toEqual({ refused: 'Questions and answers' })
  })

  test("quotes: a customer's words with who said them", () => {
    const html = drawn('quotes', { heading: 'Kind words', items: [{ quote: 'Painless.', name: 'Ada B.', role: 'Patient' }, { quote: 'Quick.', name: '', role: '' }] })
    expect(html.match(/<blockquote/g)).toHaveLength(2)
    expect(html.match(/<figcaption/g)).toHaveLength(1)
    for (const shown of ['Painless.', 'Ada B.', 'Patient']) expect(html).toContain(shown)
    // it starts by asking for a real one, never with one made up
    expect(JSON.stringify(blocks.quotes.start)).toContain('Paste a customer’s words here')
    expect(refuses('quotes', { items: [{ quote: 'x'.repeat(601), name: '', role: '' }] })).toEqual({ refused: 'Customer quotes' })
  })

  describe('text with formatting', () => {
    const body = (typed: string) => {
      const checked = check([{ type: 'text', props: { id: 'a', heading: '', body: typed } }])
      return 'content' in checked ? checked.content[0].props.body : checked
    }
    const refused = { refused: 'Text' }

    test('keeps what a writer uses, and is drawn as that with no script', () => {
      const kept =
        '<h2>Fees</h2><p>We <strong>never</strong> <em>add</em> <u>any</u> <s>more</s>. <a href="/contact">Ask</a> or run <code>fees</code>.<br>Truly.</p>' +
        '<ul><li><p>One</p><ol start="3"><li><p>Inside</p></li></ol></li></ul><blockquote><p>Said</p></blockquote><hr><pre><code>a\n  b</code></pre>' +
        '<img src="https://files.example/uploads/cat" alt="A cat">' +
        '<table><tbody><tr><th colspan="2"><p>Plan</p></th></tr><tr><td><p>Free</p></td><td><p>$0</p></td></tr></tbody></table>'
      expect(body(kept)).toBe(kept)
      const html = drawn('text', { heading: '', body: kept })
      for (const part of ['<h2', '>Fees</h2>', '>never</strong>', 'href="/contact"', 'start="3"', '<blockquote', '<pre', 'a\n  b', 'src="https://files.example/uploads/cat"', 'alt="A cat"', 'loading="lazy"', 'colSpan="2"'.toLowerCase()])
        expect(html.toLowerCase()).toContain(part.toLowerCase())
      expect(html).not.toContain('<script')
    })

    test('text saved before formatting reads as it did: paragraphs, lines, and < as typed', () => {
      expect(body('Hello\nthere\n\nif a < b & c')).toBe('<p>Hello<br>there</p><p>if a &lt; b &amp; c</p>')
      expect(drawn('text', { heading: '', body: 'if a < b\n\nthen' })).toContain('if a &lt; b</p>')
      expect(body('')).toBe('')
    })

    test('the editor opens such text as the HTML it writes, and the canvas finds what the page drew', () => {
      const kinds = specs()
      const [old, other] = toEdit(kinds, [{ type: 'text', props: { id: 'a', heading: 'x', body: 'One\n\nTwo' } }, { type: 'gone', props: { id: 'b' } }])
      expect(old.props).toEqual({ id: 'a', heading: 'x', body: '<p>One</p><p>Two</p>' })
      expect(other).toEqual({ type: 'gone', props: { id: 'b' } })
      expect(toEdit(kinds, [old])).toEqual([old])
    })

    test('nothing a browser would run, or that would restyle the page, is kept', () => {
      const bad = [
        '<p>x<script>alert(1)</script></p>', '<p>x</p><style>*{display:none}</style>', '<p onclick="alert(1)">x</p>', '<p>x<img src="x" onerror="alert(1)"></p>',
        '<p style="position:fixed" class="fixed" id="a">x</p>', '<p>x<iframe src="https://evil.example"></iframe></p>', '<p>x<svg onload="alert(1)"><title>t</title></svg></p>',
        '<p>x<math><mtext><table><mglyph><style><img src onerror=alert(1)></style></mglyph></table></mtext></math></p>', '<p>x</p><!-- a --><noscript><p title="</noscript><img src=x onerror=alert(1)>"></p></noscript>',
        '<p><a href="javascript:alert(1)">x</a></p>', '<p><a href=" java\nscript:alert(1)">x</a></p>',
      ]
      for (const typed of bad) {
        expect([typed, body(typed)]).toEqual([typed, '<p>x</p>'])
        expect(drawn('text', { heading: '', body: typed })).not.toMatch(/script|onerror|onclick|alert|iframe|fixed/)
      }
    })

    test('a page has one main heading, so the largest here is the next one down', () => {
      expect(body('<h1>A</h1><h3>B</h3><h6>C</h6>')).toBe('<h2>A</h2><h3>B</h3><h4>C</h4>')
    })

    test('writing pasted from elsewhere becomes the same few parts', () => {
      expect(body('<div class="a">\n<p>One\n two</p>\n\n<div>Three <b>four</b></div>\n</div>')).toBe('<p>One two</p><p>Three <strong>four</strong></p>')
      // Google Docs puts everything in one <b>
      expect(body('<div><b style="font-weight:normal"><p>One</p><p>Two</p></b></div>')).toBe('<p>One</p><p>Two</p>')
      expect(body('<figure><img src="https://a.example/b.jpg" alt=""><figcaption>Us</figcaption></figure>')).toBe('<img src="https://a.example/b.jpg" alt=""><p>Us</p>')
      expect(body('<p></p><p>  </p>')).toBe('')
    })

    test('cleaning what is already clean changes nothing', () => {
      for (const typed of ['<p>a &amp;lt; "b" &nbsp; c</p>', '<pre>\n\nx</pre>', '<ul>\n<li>a<ul><li>b</li></ul></li>\nloose</ul>', '<p><button><p>in</p></button></p>', '<blockquote>a<p>b</p></blockquote>', '<table><tr><td>a</table>', '<p><a href="https://a.example/?b=1&amp;c=2">d</a></p>', '<li>alone</li>']) {
        const once = body(typed) as string
        expect([typed, body(once)]).toEqual([typed, once])
      }
    })

    test('a picture is an address, never the picture itself, and one too long or too deep breaks nothing', () => {
      expect(body('<p>a</p><img src="data:image/png;base64,iVBORw0KGgo=">')).toEqual(refused)
      expect(body('<p>a</p><img alt="b" src=" DATA:image/png;base64,iVBORw0KGgo=">')).toEqual(refused)
      expect(body(`<p>${'a'.repeat(100_001)}</p>`)).toEqual(refused)
      expect(typeof body(`<p>${'<b>'.repeat(20_000)}x`)).toBe('string')
    })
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

  test('one in the middle of a text is in use too', async () => {
    const url = 'https://images.example/uploads/dog'
    const [{ id }] = await db`insert into images (url, name) values (${url}, 'dog.webp') returning id`
    const checked = check([{ type: 'text', props: { id: 'text-1', heading: '', body: `<p>Our dog</p><img src="${url}" alt="">` } }])
    if (!('content' in checked)) throw new Error(checked.refused)
    const result = await createPage({ ...draft('dogs', 'Our dogs', false), content: checked.content })
    if (!('page' in result)) throw new Error(result.refused)
    await expect(deleteImage(id)).rejects.toThrow('“Our dogs” shows this image.')
    await deletePage(result.page.id)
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
    expect(await setLook(look({ css: 'body{color:red}' }), member)).toMatchObject({ refused: expect.stringContaining('owner'), field: 'css' })
    expect(await setLook(look({ accent: '#0d9488' }), member)).toMatchObject({ saved: { accent: '#0d9488', css: '' } })
    expect(await setLook(look({ accent: '#0d9488', css: 'body{color:red}' }), owner)).toMatchObject({ saved: { css: 'body{color:red}' } })
    // a member saving the rest keeps the owner's CSS as it is
    expect(await setLook(look({ accent: '#2563eb', css: 'body{color:red}' }), member)).toMatchObject({ saved: { accent: '#2563eb' } })
  })

  test('refuses an image that is not a full https address, and a colour that is not one', async () => {
    expect(await setLook(look({ shareImage: '/card.png' }), owner)).toMatchObject({ field: 'shareImage' })
    expect(await setLook(look({ logo: 'javascript:alert(1)' }), owner)).toMatchObject({ field: 'logo' })
    expect(await setLook(look({ accent: 'red;}body{display:none' }), owner)).toMatchObject({ field: 'accent' })
  })

  test('a save is on every page at once: theme and custom CSS in <head>, after the stylesheet', async () => {
    await setLook(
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
    await setLook({ ...before, css: '.site-wide{color:blue}' }, owner)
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
    await setLook(before, owner)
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
    await setLook(DEFAULTS, owner)
    await deleteImage(logoId)
    expect(await db`select 1 from images where id = ${logoId}`).toHaveLength(0)
  })
})

describe('the menu and footer', () => {
  const link = (label: string, to: string) => ({ label, to })
  const look = (changes: Partial<Look>): Look => ({ ...DEFAULTS, ...changes })
  const part = (html: string, tag: string) => html.match(new RegExp(`<${tag} [^>]*>.*?</${tag}>`, 's'))?.[0] ?? ''
  const links = (html: string) => [...html.matchAll(/<a href="([^"]*)"[^>]*>([^<]*)<\/a>/g)].map(([, to, label]) => [label, to])
  const settingsVersion = async () => Number((await db`select version from rsc_versions where name like '%settings'`)[0]?.version ?? 0)
  // it frames every page: leave none for the tests after
  afterAll(async () => void (await setLook(DEFAULTS, owner)))

  test('without either, a page is drawn exactly as before', async () => {
    await setLook(DEFAULTS, owner)
    expect(await app.markup('/')).toMatch(/<main class="site min-h-dvh pb-20" data-scheme="system"><div class="site-hero">/)
    await setLook(look({ logo: 'https://files.example/uploads/logo.png', name: 'Acme' }), owner)
    expect(await app.markup('/')).toContain(
      '<header class="site-header mx-auto flex w-full max-w-3xl px-5 pt-8"><a href="/" class="site-logo-link"><img src="https://files.example/uploads/logo.png" alt="Acme" class="site-logo h-9 w-auto"/></a></header><div class="site-hero">',
    )
    expect(await app.markup('/')).not.toContain('<footer')
  })

  test('are on every page, the blog too: pages by where they are, addresses as typed', async () => {
    const page = await made('menu/services', 'Services')
    await setLook(
      look({ menu: [link('What we do', page.id), link('Blog', '/blog'), link('Shop', 'shop.example/sale')], footerText: '© Acme\n1 Main St', footerLinks: [link('Email us', 'mailto:a@acme.example')] }),
      owner,
    )
    for (const at of ['/', '/menu/services', '/blog']) {
      const html = await app.markup(at)
      // no logo: the site's name takes its place
      expect([at, links(part(html, 'header'))]).toEqual([
        at,
        [
          ['Acme Rockets', '/'],
          ['What we do', '/menu/services'],
          ['Blog', '/blog'],
          ['Shop', 'https://shop.example/sale'],
        ],
      ])
      expect(part(html, 'header')).toContain('class="site-menu')
      expect(part(html, 'footer')).toContain('class="site-footer')
      expect(part(html, 'footer')).toContain('© Acme\n1 Main St')
      expect(links(part(html, 'footer'))).toEqual([['Email us', 'mailto:a@acme.example']])
    }
  })

  test('a page that moves takes its link along; one no longer shown leaves the menu', async () => {
    const page = await made('menu/before', 'Moving')
    const other = await made('menu/unrelated', 'Unrelated')
    await setLook(look({ menu: [link('Moving', page.id)] }), owner)
    const menu = async () => links(part(await app.markup('/'), 'nav'))
    expect(await menu()).toEqual([['Moving', '/menu/before']])

    let version = await settingsVersion()
    await savePage(page.id, 1, draft('menu/after', 'Moving'), owner)
    expect(await menu()).toEqual([['Moving', '/menu/after']])
    expect(await settingsVersion()).toBeGreaterThan(version)

    // what no menu shows replaces no other page's kept copy
    version = await settingsVersion()
    await savePage(page.id, 2, draft('menu/after', 'New words'), owner)
    await savePage(other.id, 1, draft('menu/elsewhere', 'Unrelated'), owner)
    expect(await settingsVersion()).toBe(version)

    await savePage(page.id, 3, draft('menu/after', 'Moving', false), owner)
    expect(await menu()).toEqual([])
    expect(await app.markup('/')).not.toContain('<header class="site-header')
    await savePage(page.id, 4, draft('menu/after', 'Moving'), owner)
    expect(await menu()).toEqual([['Moving', '/menu/after']])
    await deletePage(page.id)
    expect(await menu()).toEqual([])
  })

  test('a page joins the menu of every page on its date', async () => {
    const soon = await createPage({ ...draft('menu/soon', 'Soon'), publishAt: at(1_500) })
    if (!('page' in soon)) throw new Error(soon.refused)
    await setLook(look({ footerLinks: [link('Soon', soon.page.id)] }), owner)
    expect(await app.markup('/')).not.toContain('/menu/soon')
    await runSchedule({ log: () => {} })
    const version = await settingsVersion()
    await Bun.sleep(1_600)
    await runSchedule({ log: () => {} })
    expect(await settingsVersion()).toBeGreaterThan(version)
    expect(links(part(await app.markup('/'), 'footer'))).toEqual([['Soon', '/menu/soon']])
  })

  test('refuses a link a browser would run, one without words, and a ninth', async () => {
    const refused = async (changes: Partial<Look>) => (await setLook(look(changes), owner)) as { field?: string }
    expect(await refused({ menu: [link('Ok', '/a'), link('Bad', 'javascript:alert(1)')] })).toMatchObject({ field: 'menu.1.to' })
    expect(await refused({ footerLinks: [link('', '/a')] })).toMatchObject({ field: 'footerLinks.0.label' })
    expect(await refused({ menu: Array.from({ length: 9 }, () => link('A', '/a')) })).toMatchObject({ field: 'menu' })
  })

  test('the settings page lists the pages to pick, and says which are not shown', async () => {
    await made('menu/hidden', 'Not ready', false)
    const html = await (await app.fetch('/admin/settings', { headers: signedIn() })).text()
    expect(html).toContain('Menu and footer')
    expect(html).toContain('Not ready')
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

describe('changes that wait', () => {
  test('are not on the site until put live, and then are gone from waiting', async () => {
    const page = await made('bakery', 'Fresh bread')
    const kept = await keepForLater(page.id, page.version, { ...draft('bakery', 'Fresh cakes'), publishAt: at(-60_000) }, member)
    expect(kept).toMatchObject({ page: { title: 'Fresh bread', version: 2 } })
    expect(await app.markup('/bakery')).toContain('Fresh bread')
    expect(await app.markup('/bakery')).not.toContain('Fresh cakes')
    expect(await waitingFor(page.id)).toMatchObject({ by: 'Ada', draft: { title: 'Fresh cakes', publishAt: expect.any(Date), unpublishAt: null } })

    expect(await putLive(page.id, 2, member)).toMatchObject({ page: { title: 'Fresh cakes', version: 3 } })
    expect(await app.markup('/bakery')).toContain('Fresh cakes')
    expect(await waitingFor(page.id)).toBeNull()
    expect(await putLive(page.id, 3, member)).toMatchObject({ refused: expect.stringContaining('Nothing is waiting') })
  })

  test('a save from an editor opened before them is refused, and so is putting live what was changed since', async () => {
    const page = await made('two-tabs', 'First')
    await keepForLater(page.id, 1, draft('two-tabs', 'Second'), owner)
    expect(await savePage(page.id, 1, draft('two-tabs', 'Old tab'), owner)).toMatchObject({ refused: expect.stringContaining('saved somewhere else') })
    expect(await keepForLater(page.id, 1, draft('two-tabs', 'Old tab'), owner)).toMatchObject({ refused: expect.stringContaining('saved somewhere else') })
    await keepForLater(page.id, 2, draft('two-tabs', 'Third'), owner)
    // whoever looked at the preview saw Second, not Third
    expect(await putLive(page.id, 2, owner)).toMatchObject({ refused: expect.stringContaining('saved somewhere else') })
    expect(await discardWaiting(page.id, 2)).toMatchObject({ refused: expect.stringContaining('saved somewhere else') })
    expect(await waitingFor(page.id)).toMatchObject({ draft: { title: 'Third' } })
  })

  test('discarded, the page is as it was', async () => {
    const page = await made('discarded', 'Kept')
    await keepForLater(page.id, 1, draft('discarded', 'Not this'), owner)
    expect(await discardWaiting(page.id, 2)).toMatchObject({ page: { title: 'Kept', version: 3 } })
    expect(await waitingFor(page.id)).toBeNull()
    expect(await app.markup('/discarded')).toContain('Kept')
  })

  test('an address taken meanwhile is refused, and they keep waiting', async () => {
    const page = await made('moving', 'Moving')
    await keepForLater(page.id, 1, draft('moved-here', 'Moving'), owner)
    await made('moved-here', 'Quicker')
    expect(await putLive(page.id, 2, owner)).toMatchObject({ field: 'slug' })
    expect(await waitingFor(page.id)).not.toBeNull()
    expect(await keepForLater(page.id, 2, draft('admin', 'Moving'), owner)).toMatchObject({ field: 'slug' })
  })

  test("a page's CSS is still the owner's: a member keeps what the owner wrote, and can't put it live", async () => {
    const page = await made('css-waits', 'Styled')
    const red = { ...draft('css-waits', 'Styled'), css: 'body{color:red}' }
    expect(await keepForLater(page.id, 1, red, member)).toMatchObject({ field: 'css' })
    await keepForLater(page.id, 1, red, owner)
    expect(await keepForLater(page.id, 2, { ...red, title: 'By Grace' }, member)).toMatchObject({ page: { version: 3 } })
    expect(await putLive(page.id, 3, member)).toMatchObject({ field: 'css' })
    expect(await putLive(page.id, 3, owner)).toMatchObject({ page: { css: 'body{color:red}' } })
  })

  test('an image they show is not deleted', async () => {
    const url = 'https://images.example/uploads/waiting'
    const [{ id }] = await db`insert into images (url, name) values (${url}, 'cake.webp') returning id`
    const page = await made('cake', 'Cake')
    await keepForLater(page.id, 1, { ...draft('cake', 'Cake'), content: [{ type: 'image', props: { id: 'image-1', src: url, alt: '', caption: '' } }] }, owner)
    await expect(deleteImage(id)).rejects.toThrow('“Cake” shows this image')
    await discardWaiting(page.id, 2)
    await deleteImage(id)
    expect(await db`select 1 from images where id = ${id}`).toHaveLength(0)
  })

  test('the list says so, the editor opens them, and the preview shows them to the team alone', async () => {
    const page = await made('previewed', 'What visitors see')
    const preview = `/admin/pages/${page.id}/preview`
    const get = async (at: string) => app.fetch(at, { headers: signedIn() })
    // found out while the page streams, so it is what it says and not its status
    expect(await (await get(preview)).text()).not.toContain('Put live')
    await keepForLater(page.id, 1, draft('previewed', 'What is waiting'), owner)

    expect((await app.fetch(preview, { redirect: 'manual' })).status).toBe(401)
    const html = await (await get(preview)).text()
    expect(html).toContain('What is waiting')
    expect(html).toContain('Put live')
    expect(await (await get(`/admin/pages/${page.id}`)).text()).toContain('What is waiting')
    expect(await (await get('/admin/pages?q=What+visitors')).text()).toContain('Live, changes waiting')
  })
})

describe('earlier versions', () => {
  test('what visitors saw is kept each time it changes; one comes back where the page is now', async () => {
    const page = await made('history', 'One')
    expect(await earlierVersions(page.id)).toEqual([])
    await savePage(page.id, 1, draft('history', 'Two'), owner)
    await savePage(page.id, 2, draft('history-moved', 'Three'), { ...owner, name: 'Grace' })
    // a save that changes nothing leaves nothing to go back to
    await savePage(page.id, 3, draft('history-moved', 'Three'), owner)
    const list = await earlierVersions(page.id)
    expect(list.map(({ title, by }) => [title, by])).toEqual([['Two', 'Grace'], ['One', 'Ada']])

    expect(await bringBack(page.id, 4, list[1].id, owner)).toMatchObject({ page: { title: 'One', slug: 'history-moved', published: true } })
    expect(await app.markup('/history-moved')).toContain('One')
    // and that can be undone too
    expect((await earlierVersions(page.id))[0].title).toBe('Three')
  })

  test('a page nobody could see keeps none', async () => {
    const page = await made('unseen', 'One', false)
    await savePage(page.id, 1, draft('unseen', 'Two'), owner)
    expect(await earlierVersions(page.id)).toEqual([])
  })

  test('only the newest are kept', async () => {
    const page = await made('many', 'v0')
    for (let n = 1; n <= VERSIONS_KEPT + 2; n++) await savePage(page.id, n, draft('many', `v${n}`), owner)
    const list = await earlierVersions(page.id)
    expect(list).toHaveLength(VERSIONS_KEPT)
    expect(list[0].title).toBe(`v${VERSIONS_KEPT + 1}`)
  })

  test("is refused over changes that wait, for another page's version, and to a stranger", async () => {
    const page = await made('strict', 'One')
    const other = await made('strict-other', 'Other')
    await savePage(page.id, 1, draft('strict', 'Two'), owner)
    const [one] = await earlierVersions(page.id)
    expect(await earlierVersion(other.id, one.id)).toBeNull()
    expect(await bringBack(other.id, 1, one.id, owner)).toMatchObject({ refused: expect.any(String) })
    await keepForLater(page.id, 2, draft('strict', 'Three'), owner)
    expect(await bringBack(page.id, 3, one.id, owner)).toMatchObject({ refused: expect.stringContaining('waiting') })
    expect(await waitingFor(page.id)).not.toBeNull()

    for (const at of [`/admin/pages/${page.id}/history`, `/admin/pages/${page.id}/history/${one.id}`]) {
      expect((await app.fetch(at, { redirect: 'manual' })).status).toBe(401)
      const res = await app.fetch(at, { headers: signedIn() })
      expect([at, res.status]).toEqual([at, 200])
      expect(await res.text()).toContain('One')
    }
    expect(await (await app.fetch(`/admin/pages/${other.id}/history/${one.id}`, { headers: signedIn() })).text()).not.toContain('Bring it back')
  })

  test('go with their page', async () => {
    const page = await made('gone', 'One')
    await savePage(page.id, 1, draft('gone', 'Two'), owner)
    await keepForLater(page.id, 2, draft('gone', 'Three'), owner)
    await deletePage(page.id)
    expect(await db`select 1 from page_versions where page_id = ${page.id} union all select 1 from waiting where page_id = ${page.id}`).toHaveLength(0)
  })
})

describe('site settings that wait, and earlier ones', () => {
  const look = (changes: Partial<Look> = {}): Look => ({ ...DEFAULTS, ...changes })
  const stale = { refused: expect.stringContaining('saved somewhere else') }
  const at = async () => (await lookNow()).version
  // each starts from the template's look with nothing waiting and nothing kept
  beforeEach(async () => {
    await setLook(DEFAULTS, owner)
    await db`delete from look_versions`
  })
  afterAll(async () => void (await setLook(DEFAULTS, owner)))

  test('are not on the site until put live, and then are gone from waiting', async () => {
    const from = await at()
    expect(await keepLookForLater(from, look({ accent: '#0D9488' }), member)).toMatchObject({ saved: { accent: '#0d9488' }, version: from + 1 })
    expect(await siteSettings()).toEqual(DEFAULTS)
    expect(await (await app.fetch('/')).text()).not.toContain('#0d9488')
    expect(await waitingLook()).toMatchObject({ by: 'Ada', look: { accent: '#0d9488' } })
    expect(await earlierLooks()).toEqual([])

    expect(await putLookLive(from + 1, member)).toMatchObject({ version: from + 2 })
    expect(await (await app.fetch('/')).text()).toContain('--primary:#0d9488')
    expect(await waitingLook()).toBeNull()
    expect(await putLookLive(from + 2, member)).toMatchObject({ refused: expect.stringContaining('Nothing is waiting') })
  })

  test('nobody writes over, drops or puts live what they have not seen', async () => {
    const from = await at()
    await keepLookForLater(from, look({ name: 'Second' }), owner)
    expect(await saveSettings(from, look({ name: 'Old tab' }), owner)).toMatchObject(stale)
    expect(await keepLookForLater(from, look({ name: 'Old tab' }), owner)).toMatchObject(stale)
    await keepLookForLater(from + 1, look({ name: 'Third' }), owner)
    expect(await putLookLive(from + 1, owner)).toMatchObject(stale)
    expect(await discardLook(from + 1)).toMatchObject(stale)
    expect(await waitingLook()).toMatchObject({ look: { name: 'Third' } })
    expect(await discardLook(from + 2)).toEqual({ version: from + 3 })
    expect(await waitingLook()).toBeNull()
    expect(await siteSettings()).toEqual(DEFAULTS)
  })

  test('a site that never saved its settings can keep some for later', async () => {
    await db`delete from settings`
    expect(await keepLookForLater(1, look({ name: 'First' }), owner)).toMatchObject({ version: 2 })
    expect((await lookNow()).look).toEqual(DEFAULTS)
  })

  test('the custom CSS is still the owner’s: a member keeps what the owner wrote, and can’t put it live', async () => {
    const from = await at()
    const mine = look({ css: 'body{color:red}' })
    expect(await keepLookForLater(from, mine, member)).toMatchObject({ field: 'css' })
    await keepLookForLater(from, mine, owner)
    expect(await keepLookForLater(from + 1, { ...mine, name: 'Acme' }, member)).toMatchObject({ saved: { name: 'Acme', css: mine.css } })
    expect(await putLookLive(from + 2, member)).toMatchObject({ field: 'css' })
    expect(await putLookLive(from + 2, owner)).toMatchObject({ saved: { css: mine.css } })
  })

  test('an image they use is not deleted, and what the schema refuses is not kept', async () => {
    const url = 'https://images.example/uploads/waiting-logo'
    const [{ id }] = await db`insert into images (url, name) values (${url}, 'logo.webp') returning id`
    const from = await at()
    expect(await keepLookForLater(from, look({ logo: 'javascript:alert(1)' }), owner)).toMatchObject({ field: 'logo' })
    await keepLookForLater(from, look({ logo: url }), owner)
    await expect(deleteImage(id)).rejects.toThrow('The site settings use this image')
    await discardLook(from + 1)
    await deleteImage(id)
    expect(await db`select 1 from images where id = ${id}`).toHaveLength(0)
  })

  test('what they were is kept each time they change; one comes back, unless changes wait', async () => {
    await setLook(look({ name: 'One' }), owner)
    await setLook(look({ name: 'Two' }), { ...owner, name: 'Grace' })
    // a save that changes nothing leaves nothing to go back to
    await setLook(look({ name: 'Two' }), owner)
    const [newest, template] = await earlierLooks()
    expect([newest.by, template.by]).toEqual(['Grace', 'Ada'])
    expect(await earlierLook(newest.id)).toMatchObject({ look: { name: 'One' } })
    expect(await earlierLook('junk')).toBeNull()

    const from = await at()
    await keepLookForLater(from, look({ name: 'Waits' }), owner)
    expect(await bringLookBack(from + 1, newest.id, owner)).toMatchObject({ refused: expect.stringContaining('waiting') })
    await discardLook(from + 1)
    expect(await bringLookBack(from + 2, newest.id, owner)).toMatchObject({ saved: { name: 'One' } })
    expect(await siteSettings()).toMatchObject({ name: 'One' })

    for (let n = 0; n < VERSIONS_KEPT + 2; n++) await setLook(look({ name: `v${n}` }), owner)
    expect(await earlierLooks()).toHaveLength(VERSIONS_KEPT)
  })

  test('the settings page opens what waits; the preview shows it on any page, to the team alone', async () => {
    const get = async (to: string) => (await app.fetch(to, { headers: signedIn() })).text()
    expect(await get('/admin/settings/preview')).not.toContain('Put live')
    await keepLookForLater(await at(), look({ footerText: 'Waiting footer', accent: '#0d9488' }), owner)

    expect((await app.fetch('/admin/settings/preview', { redirect: 'manual' })).status).toBe(401)
    const html = await get('/admin/settings/preview')
    expect(html).toContain('Waiting footer')
    expect(html).toContain('--primary:#0d9488')
    expect(html).toContain('Put live')
    const page = await made('look-at-me', 'Look at me')
    expect(await get(`/admin/settings/preview?page=${page.id}`)).toContain('Waiting footer')
    expect(await get('/admin/settings')).toContain('not on the site yet')

    await putLookLive(await at(), owner)
    const [{ id }] = await earlierLooks()
    expect(await get('/admin/settings/history')).toContain(id)
    const old = await get(`/admin/settings/history/${id}`)
    expect(old).toContain('Bring it back')
    expect(old).not.toContain('Waiting footer')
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
    const answer = await send('/contact?ref=ad', { name: 'Grace', email: 'Grace@Example.com', message: 'Do you ship to the moon?' })
    expect(answer).toContain('we will reply')
    const [kept] = await db`select name, email, message, page from messages where message = 'Do you ship to the moon?'`
    // the page it was sent from, without its query
    expect(kept).toEqual({ name: 'Grace', email: 'grace@example.com', message: 'Do you ship to the moon?', page: '/contact' })
    // and its owners are told, by homeport, with Grace to reply to
    expect(notices.at(-1)).toEqual({
      subject: 'New message from Grace',
      text: 'Do you ship to the moon?\n\nFrom Grace (grace@example.com), on /contact',
      reply_to: 'grace@example.com',
    })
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

describe("a member's own AI app, at /mcp", () => {
  const ada = homeportUser({ via: 'Claude' })
  const grace = homeportUser({ sub: 'u-2', name: 'Grace', roles: ['member'], via: 'Claude' })
  const post = (body: unknown, headers: Record<string, string> = {}) =>
    app.fetch('/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...headers }, body: JSON.stringify(body) })
  /** The message in an answer, sent whole or as a stream. */
  const message = async (res: Response) => {
    const text = await res.text()
    return JSON.parse(text.startsWith('{') ? text : text.split('\n').find((l) => l.startsWith('data: {'))!.slice(6))
  }
  async function call(name: string, args: Record<string, unknown> = {}, token = ada) {
    const { result, error } = await message(await post({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, signedIn(token)))
    if (error) return { refused: String(error.message) }
    const text: string = result.content[0].text
    return result.isError ? { refused: text } : JSON.parse(text)
  }
  const visitorSees = async (path: string) => (await app.fetch(path)).text()

  test('is closed to anyone homeport does not name', async () => {
    const list = { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }
    for (const headers of [{}, signedIn(strangerUser()), signedIn(homeportUser({ exp: 1 }))]) {
      const res = await post(list, headers)
      expect(res.status).toBe(401)
      expect(await res.text()).not.toContain('site_overview')
    }
  })

  test('answers the newest protocol and the one before it, and holds no connection open', async () => {
    const version = '2026-07-28'
    const meta = { 'io.modelcontextprotocol/protocolVersion': version, 'io.modelcontextprotocol/clientCapabilities': {}, 'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' } }
    const found = await post({ jsonrpc: '2.0', id: 1, method: 'server/discover', params: { _meta: meta } }, { ...signedIn(ada), 'mcp-protocol-version': version, 'mcp-method': 'server/discover' })
    expect(found.status).toBe(200)
    expect((await message(found)).result.capabilities.tools.listChanged).toBeFalsy()

    const began = await post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } } }, signedIn(ada))
    expect((await message(began)).result.serverInfo.title).toBe('Acme Rockets')
  })

  test('can look and suggest: no tool puts live, deletes, or reads what visitors sent', async () => {
    const { result } = await message(await post({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }, signedIn(ada)))
    const tools: { name: string; title?: string; annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean } }[] = result.tools
    expect(tools.map(({ name }) => name)).toEqual(['site_overview', 'read_page', 'create_page', 'change_page', 'change_look', 'list_pictures', 'add_picture'])
    for (const { name, title, annotations } of tools) {
      expect([name, !!title, annotations?.readOnlyHint === true || annotations?.destructiveHint === false]).toEqual([name, true, true])
    }
  })

  test('is told the pages, the look and every block', async () => {
    const site = await call('site_overview')
    expect(site.address).toBe('https://acme.example')
    expect(Object.keys(site.blocks)).toEqual(Object.keys(blocks))
    expect(site.pages.map(({ title }: { title: string }) => title)).toContain('Acme Rockets')
    expect(site.you).toEqual({ canChangeCss: true, canAddPictures: false })
    expect((await call('site_overview', {}, grace)).you.canChangeCss).toBe(false)
  })

  test('a page it makes is seen by nobody until a person puts it live', async () => {
    const page = await call('create_page', { title: 'Our bakery', address: 'ai-bakery', blocks: [{ type: 'hero', fields: { heading: 'Bread, daily' } }, { type: 'text', fields: { body: '<p>Hi <script>alert(1)</script><strong>there</strong></p>' } }] })
    expect(page).toMatchObject({ live: false, address: '/ai-bakery', preview: `https://acme.example/admin/pages/${page.page}/preview` })
    expect((await app.fetch('/ai-bakery')).status).toBe(404)

    const held = await waitingFor(page.page)
    expect(held?.by).toBe('Ada, with Claude')
    expect(JSON.stringify(held?.draft.content)).not.toContain('script')
    const preview = await (await app.fetch(`/admin/pages/${page.page}/preview`, { headers: signedIn() })).text()
    expect(preview).toContain('Bread, daily')
    expect(preview).toContain('shows the page to visitors')

    expect(await putLive(page.page, page.version, owner)).toMatchObject({ page: { published: true } })
    expect(await visitorSees('/ai-bakery')).toContain('Bread, daily')
  })

  test('a change waits, keeps the rest of the page, and builds on what already waits', async () => {
    const page = await made('ai-change', 'As it was')
    const read = await call('read_page', { page: page.id })
    expect(read).toMatchObject({ version: 1, title: 'As it was', changesWaiting: null, blocks: [{ type: 'hero', id: 'hero-1' }] })

    const first = await call('change_page', { page: page.id, version: 1, edits: [{ id: 'hero-1', fields: { heading: 'As it will be' } }] })
    expect(first).toMatchObject({ live: false, version: 2 })
    expect(await call('change_page', { page: page.id, version: 2, description: 'Said twice' })).toMatchObject({ version: 3 })
    expect(await visitorSees('/ai-change')).toContain('As it was')
    expect(await visitorSees('/ai-change')).not.toContain('As it will be')
    expect((await waitingFor(page.id))?.draft).toMatchObject({ title: 'As it was', description: 'Said twice', published: true, content: [{ props: { id: 'hero-1', heading: 'As it will be', align: 'left' } }] })
  })

  test('is refused over a page changed since it read it', async () => {
    const page = await made('ai-stale', 'Mine')
    await keepForLater(page.id, 1, draft('ai-stale', 'A person was here'), owner)
    expect((await call('change_page', { page: page.id, version: 1, title: 'Too late' })).refused).toContain('Nothing was changed')
    expect((await waitingFor(page.id))?.draft.title).toBe('A person was here')
  })

  test('is told what is wrong with a block, so it can put it right', async () => {
    const page = await made('ai-blocks', 'Blocks')
    const send = async (type: string, fields: Record<string, unknown>) => (await call('change_page', { page: page.id, version: 1, blocks: [{ type, fields }] })).refused
    expect(await send('carousel', {})).toContain('there is no block "carousel"')
    expect(await send('hero', { headline: 'Hi' })).toContain('has no field "headline"')
    expect(await send('features', { items: [{ name: 'Hi' }] })).toContain('has no field "name"')
    expect(await send('hero', { heading: 'x'.repeat(121) })).toContain('hero heading')
    expect((await call('change_page', { page: page.id, version: 1, edits: [{ id: 'nope', fields: {} }] })).refused).toContain('no block with the id nope')
    expect(await waitingFor(page.id)).toBeNull()
  })

  test("CSS is the owner's, through an AI app too", async () => {
    const page = await made('ai-css', 'Styled')
    expect(await call('change_page', { page: page.id, version: 1, css: 'body{color:red}' }, grace)).toHaveProperty('refused')
    expect(await call('create_page', { title: 'Hers', address: 'ai-css-2', css: 'body{color:red}', blocks: [] }, grace)).toHaveProperty('refused')
    expect(await db`select 1 from pages where slug = 'ai-css-2'`).toHaveLength(0)
    expect(await call('change_look', { version: (await lookNow()).version, css: 'body{color:red}' }, grace)).toHaveProperty('refused')
    expect(await call('change_page', { page: page.id, version: 1, css: 'body{color:red}' })).toMatchObject({ version: 2 })
  })

  test('the look waits too, and what it leaves out stays', async () => {
    const before = await lookNow()
    const kept = await call('change_look', { version: before.version, accent: '#0f766e' })
    expect(kept).toMatchObject({ live: false, preview: 'https://acme.example/admin/settings/preview' })
    expect(await lookNow()).toMatchObject({ look: before.look })
    expect(await waitingLook()).toMatchObject({ by: 'Ada, with Claude', look: { ...before.look, accent: '#0f766e' } })
    expect(await call('change_look', { version: before.version, name: 'Too late' })).toHaveProperty('refused')
    await discardLook(kept.version)
  })

  test('no page can take its address', () => {
    expect(slugRefusal('mcp')).not.toBeNull()
  })

  test('without storage it is told where the person adds it', async () => {
    expect((await call('add_picture', { from: 'https://images.example/a.png', name: 'A' })).refused).toContain('no storage for pictures')
  })
})

describe('a picture copied from an address', () => {
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const outside = { address: '93.184.215.14', family: 4 }
  /** A network with these names, and what each address on it answers. */
  function net(names: Record<string, { address: string; family: number }[]>, answers: Record<string, string> = {}) {
    const asked: string[] = []
    const stand: Net = {
      resolve: async (host) => names[host] ?? [],
      get: async (url, to) => {
        asked.push(`${url.href} at ${to.address}`)
        const location = answers[url.href]
        return location ? { status: 302, location, body: new Uint8Array() } : { status: 200, body: png }
      },
    }
    return { stand, asked }
  }

  test('only an address anyone could reach is public', () => {
    for (const address of ['93.184.215.14', '1.1.1.1', '2606:4700::1111']) expect([address, isPublicAddress(address)]).toEqual([address, true])
    for (const address of [
      '127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '255.255.255.255',
      '::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '::ffff:10.0.0.1', '64:ff9b::7f00:1', '2002:7f00:1::', '2001:db8::1', 'localhost', '',
    ]) expect([address, isPublicAddress(address)]).toEqual([address, false])
  })

  test('is fetched from the very address that was checked', async () => {
    const { stand, asked } = net({ 'images.example': [outside] })
    expect(await pictureFrom('https://images.example/a.png', 100, stand)).toEqual({ bytes: png })
    expect(asked).toEqual(['https://images.example/a.png at 93.184.215.14'])
  })

  test('nothing private is asked, however it is spelled', async () => {
    const { stand, asked } = net({ 'inside.example': [{ address: '10.0.0.5', family: 4 }], 'both.example': [outside, { address: '127.0.0.1', family: 4 }] })
    for (const address of [
      'http://images.example/a.png', 'file:///etc/passwd', 'data:image/png;base64,AA', 'not an address', 'https://u:p@images.example/a.png', 'https://images.example:8443/a.png',
      'https://127.0.0.1/a.png', 'https://2130706433/a.png', 'https://0x7f.1/a.png', 'https://[::1]/a.png', 'https://[::ffff:169.254.169.254]/a.png',
      'https://inside.example/a.png', 'https://both.example/a.png', 'https://unknown.example/a.png',
    ]) expect([address, await pictureFrom(address, 100, stand)]).toEqual([address, { refused: expect.any(String) }])
    expect(asked).toEqual([])
  })

  test('a redirect is checked like the first address, and does not go on for ever', async () => {
    const names = { 'images.example': [outside], 'inside.example': [{ address: '10.0.0.5', family: 4 }] }
    for (const to of ['https://inside.example/', 'https://169.254.169.254/latest/meta-data/', 'http://images.example/b.png', 'https://images.example/a.png']) {
      const { stand, asked } = net(names, { 'https://images.example/a.png': to })
      expect([to, await pictureFrom('https://images.example/a.png', 100, stand)]).toEqual([to, { refused: expect.any(String) }])
      expect(asked.every((one) => one.startsWith('https://images.example/a.png'))).toBe(true)
      expect(asked.length).toBeLessThanOrEqual(4)
    }
    const { stand } = net(names, { 'https://images.example/a.png': '/b.png' })
    expect(await pictureFrom('https://images.example/a.png', 100, stand)).toEqual({ bytes: png })
  })

  test('a name that never answers is given up on', async () => {
    const stand: Net = { resolve: () => new Promise(() => {}), get: () => Promise.reject(new Error('asked')) }
    expect(await pictureFrom('https://images.example/a.png', 100, stand, 50)).toEqual({ refused: 'The picture could not be fetched from there.' })
  }, 2000)

  test('what is not a picture is not kept, whatever it says it is', async () => {
    for (const text of ['<svg xmlns="http://www.w3.org/2000/svg"/>', '<html>', '']) expect(await keepPicture(new TextEncoder().encode(text))).toBeNull()
  })
})
