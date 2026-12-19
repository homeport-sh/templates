import type { ReactNode } from 'react'
import * as z from 'zod'
import { contact } from '@/forms/contact'
import { signup } from '@/forms/signup'
import { href, imageSrc } from '@/lib/href'
import type { BlockOnPage, BlockSpec, Content, FieldSpec } from './spec'

// The blocks a page is built from. Server components, all of them: they may
// be async and read the database, and neither the site nor the editor ever
// sends their code to a browser.

interface Block<Data extends Record<string, unknown>> {
  label: string
  group: string
  schema: z.ZodType<Data>
  fields: Record<keyof Data & string, FieldSpec>
  start: Data
  draw: (data: Data) => ReactNode | Promise<ReactNode>
}

// Keeps each block's data typed in its own draw(), and the list of them plain.
type AnyBlock = Omit<Block<Record<string, unknown>>, 'schema' | 'draw'> & {
  schema: z.ZodType<Record<string, unknown>>
  draw: (data: never) => ReactNode | Promise<ReactNode>
}
const block = <Data extends Record<string, unknown>>(it: Block<Data>) => it as unknown as AnyBlock

const line = (max = 200) => z.string().max(max).default('')
const align = z.enum(['left', 'center']).default('left')
const alignField: FieldSpec = {
  type: 'choice',
  label: 'Align',
  options: [
    { label: 'Left', value: 'left' },
    { label: 'Center', value: 'center' },
  ],
}
const wide = 'mx-auto w-full max-w-3xl px-5'

function Button({ label, link }: { label: string; link: string }) {
  const to = href(link)
  if (!label) return null
  const look = 'inline-flex h-11 items-center rounded-md bg-primary px-5 text-sm font-medium text-primary-foreground'
  return to ? (
    <a href={to} className={`${look} transition-opacity hover:opacity-90`}>{label}</a>
  ) : (
    <span className={look}>{label}</span>
  )
}

// The heading with its first run of the words to stand out in a span the
// site's CSS can style (.highlight); in the accent colour until it does.
function marked(heading: string, words: string): ReactNode {
  const at = words ? heading.indexOf(words) : -1
  if (at < 0) return heading
  return (
    <>
      {heading.slice(0, at)}
      <span className="highlight text-primary">{words}</span>
      {heading.slice(at + words.length)}
    </>
  )
}

export const blocks: Record<string, AnyBlock> = {
  hero: block({
    label: 'Heading',
    group: 'Text',
    schema: z.object({ eyebrow: line(60), heading: line(120), highlight: line(120), lead: line(400), align }),
    fields: {
      eyebrow: { type: 'text', label: 'Small line above' },
      heading: { type: 'text', label: 'Heading' },
      highlight: { type: 'text', label: 'Words in the heading to stand out' },
      lead: { type: 'textarea', label: 'Line below' },
      align: alignField,
    },
    start: { eyebrow: '', heading: 'A clear, short heading', highlight: '', lead: 'One line that says who this is for.', align: 'left' },
    draw: ({ eyebrow, heading, highlight, lead, align }) => (
      <header className={`${wide} pt-20 pb-6 ${align === 'center' ? 'text-center' : ''}`}>
        {eyebrow && (
          <p className="mb-6 inline-flex items-center gap-2 text-xs font-medium uppercase tracking-[0.2em] text-muted-foreground">
            <span aria-hidden className="size-1.5 rounded-full bg-primary" />
            {eyebrow}
          </p>
        )}
        <h1 className="font-display text-5xl leading-[1.05] text-balance sm:text-6xl">{marked(heading, highlight)}</h1>
        {lead && <p className="mt-5 text-lg text-pretty whitespace-pre-line text-muted-foreground">{lead}</p>}
      </header>
    ),
  }),
  text: block({
    label: 'Text',
    group: 'Text',
    schema: z.object({ heading: line(120), body: line(10_000) }),
    fields: { heading: { type: 'text', label: 'Heading' }, body: { type: 'textarea', label: 'Text' } },
    start: { heading: 'A section', body: 'Write a few sentences here. Leave an empty line to start a new paragraph.' },
    draw: ({ heading, body }) => (
      <section className={`${wide} py-8`}>
        {heading && <h2 className="font-display text-3xl text-balance">{heading}</h2>}
        {body.split(/\n\s*\n/).filter(Boolean).map((paragraph, i) => (
          <p key={i} className="mt-4 leading-relaxed text-pretty whitespace-pre-line text-muted-foreground">{paragraph}</p>
        ))}
      </section>
    ),
  }),
  features: block({
    label: 'Points',
    group: 'Text',
    schema: z.object({
      heading: line(120),
      items: z.array(z.object({ title: line(80), text: line(400) })).max(24).default([]),
    }),
    fields: {
      heading: { type: 'text', label: 'Heading' },
      items: {
        type: 'list',
        label: 'Points',
        item: 'title',
        fields: { title: { type: 'text', label: 'Title' }, text: { type: 'textarea', label: 'Text' } },
        start: { title: 'A point', text: 'What it means for the reader.' },
      },
    },
    start: {
      heading: 'Why it matters',
      items: [
        { title: 'First point', text: 'What it means for the reader.' },
        { title: 'Second point', text: 'What it means for the reader.' },
        { title: 'Third point', text: 'What it means for the reader.' },
      ],
    },
    draw: ({ heading, items }) => (
      <section className={`${wide} py-10`}>
        {heading && <h2 className="font-display text-3xl text-balance">{heading}</h2>}
        <ul className="mt-6 grid gap-x-8 gap-y-6 sm:grid-cols-2">
          {items.map((item, i) => (
            <li key={i} className="border-t pt-4">
              <h3 className="font-medium">{item.title}</h3>
              <p className="mt-1 text-pretty whitespace-pre-line text-muted-foreground">{item.text}</p>
            </li>
          ))}
        </ul>
      </section>
    ),
  }),
  image: block({
    label: 'Image',
    group: 'Media',
    schema: z.object({ src: line(2000), alt: line(300), caption: line(300) }),
    fields: {
      src: { type: 'image', label: 'Image' },
      alt: { type: 'text', label: 'Describe it, for people who cannot see it' },
      caption: { type: 'text', label: 'Caption' },
    },
    start: { src: '', alt: '', caption: '' },
    draw: ({ src, alt, caption }) => {
      const from = imageSrc(src)
      return (
        <figure className={`${wide} py-8`}>
          {from ? (
            <img src={from} alt={alt} loading="lazy" className="w-full rounded-lg" />
          ) : (
            <div className="grid aspect-video place-items-center rounded-lg border border-dashed text-sm text-muted-foreground">No image yet</div>
          )}
          {caption && <figcaption className="mt-3 text-sm text-muted-foreground">{caption}</figcaption>}
        </figure>
      )
    },
  }),
  signup: block({
    label: 'Sign-up form',
    group: 'Actions',
    schema: z.object({ heading: line(120), note: line(300), done: line(300) }),
    fields: {
      heading: { type: 'text', label: 'Heading' },
      note: { type: 'text', label: 'Line below the form' },
      done: { type: 'text', label: 'Thank-you message (blank: the usual one)' },
    },
    start: { heading: 'Be the first to know', note: 'One email when it opens. Nothing else.', done: '' },
    draw: ({ heading, note, done }) => (
      <section id="signup" className={`${wide} py-8`}>
        <div className="max-w-md">
          {heading && <h2 className="mb-4 font-medium">{heading}</h2>}
          <signup.Form {...(done ? { done } : {})} />
          {note && <p className="mt-3 text-sm text-muted-foreground">{note}</p>}
        </div>
      </section>
    ),
  }),
  contact: block({
    label: 'Contact form',
    group: 'Actions',
    schema: z.object({ heading: line(120), note: line(300), done: line(300) }),
    fields: {
      heading: { type: 'text', label: 'Heading' },
      note: { type: 'text', label: 'Line below the form' },
      done: { type: 'text', label: 'Thank-you message (blank: the usual one)' },
    },
    start: { heading: 'Get in touch', note: 'Messages arrive in the admin, under Messages.', done: '' },
    draw: ({ heading, note, done }) => (
      <section id="contact" className={`${wide} py-8`}>
        <div className="max-w-md">
          {heading && <h2 className="mb-4 font-medium">{heading}</h2>}
          <contact.Form {...(done ? { done } : {})} />
          {note && <p className="mt-3 text-sm text-muted-foreground">{note}</p>}
        </div>
      </section>
    ),
  }),
  button: block({
    label: 'Button',
    group: 'Actions',
    schema: z.object({ label: line(60), link: line(2000), align }),
    fields: { label: { type: 'text', label: 'Words' }, link: { type: 'text', label: 'Where it goes' }, align: alignField },
    start: { label: 'Get in touch', link: 'mailto:hello@example.com', align: 'left' },
    draw: ({ label, link, align }) => (
      <div className={`${wide} py-6 ${align === 'center' ? 'text-center' : ''}`}>
        <Button label={label} link={link} />
      </div>
    ),
  }),
  opening: block({
    label: 'Opening date',
    group: 'Actions',
    schema: z.object({ label: line(60), date: line(10) }),
    fields: { label: { type: 'text', label: 'Words' }, date: { type: 'date', label: 'Date' } },
    start: { label: 'Opening', date: '' },
    draw: ({ label, date }) => (
      <p className={`${wide} py-6`}>
        <span className="block text-sm text-muted-foreground">{label}</span>
        <span className="font-display text-3xl">{dateWords(date)}</span>
      </p>
    ),
  }),
}

/** 2027-03-01 as "March 1, 2027": the day that was picked, in any time zone. */
function dateWords(date: string): string {
  const day = /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00Z`) : null
  if (!day || Number.isNaN(day.getTime())) return 'Soon'
  return day.toLocaleDateString('en-US', { dateStyle: 'long', timeZone: 'UTC' })
}

/** A block, drawn from whatever was saved. Data its schema refuses draws nothing. */
export async function Drawn({ type, props }: { type: string; props: Record<string, unknown> }) {
  const found = Object.hasOwn(blocks, type) ? blocks[type] : undefined
  const data = found?.schema.safeParse(props)
  if (!found || !data?.success) return null
  // site-hero, site-signup, ...: what custom CSS styles a kind of block by
  return <div className={`site-${type}`}>{await found.draw(data.data as never)}</div>
}

/** What the editor's browser code is given: the blocks as plain data. */
export function specs(): Record<string, BlockSpec> {
  return Object.fromEntries(
    Object.entries(blocks).map(([type, { label, group, fields, start }]) => [type, { label, group, fields, start }]),
  )
}

/**
 * A page's blocks, checked by their own schemas: what nobody declared is
 * dropped. The type of the first one refused, or the blocks.
 */
export function check(content: Content): { content: Content } | { refused: string } {
  const kept: BlockOnPage[] = []
  for (const { type, props } of content) {
    const found = Object.hasOwn(blocks, type) ? blocks[type] : undefined
    if (!found) return { refused: type }
    const data = found.schema.safeParse(props)
    if (!data.success) return { refused: found.label }
    kept.push({ type, props: { ...data.data, id: props.id } })
  }
  return { content: kept }
}
