import type { ReactNode } from 'react'
import * as z from 'zod'
import { contact } from '@/forms/contact'
import { signup } from '@/forms/signup'
import { href, imageSrc } from '@/lib/href'
import { RichText, richText } from './rich-text'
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

function Included({ lines }: { lines: string[] }) {
  if (lines.length === 0) return null
  return (
    <ul className="mt-4 grid list-disc gap-1.5 pl-4 text-sm text-muted-foreground">
      {lines.map((text, i) => (
        <li key={i}>{text}</li>
      ))}
    </ul>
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
    schema: z.object({ heading: line(120), body: richText }),
    fields: { heading: { type: 'text', label: 'Heading' }, body: { type: 'rich', label: 'Text' } },
    start: { heading: 'A section', body: '<p>Write a few sentences here.</p>' },
    draw: ({ heading, body }) => (
      <section className={`${wide} py-8`}>
        {heading && <h2 className="font-display text-3xl text-balance">{heading}</h2>}
        <RichText text={body} />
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
  prices: block({
    label: 'Prices',
    group: 'Business',
    schema: z.object({
      heading: line(120),
      plans: z
        .array(z.object({ name: line(60), price: line(40), note: line(120), included: line(1000), label: line(60), link: line(2000) }))
        .max(4)
        .default([]),
    }),
    fields: {
      heading: { type: 'text', label: 'Heading' },
      plans: {
        type: 'list',
        label: 'Plans (up to 4)',
        item: 'name',
        fields: {
          name: { type: 'text', label: 'Name' },
          price: { type: 'text', label: 'Price' },
          note: { type: 'text', label: 'Line below the price' },
          included: { type: 'textarea', label: 'What it includes, one on each line' },
          label: { type: 'text', label: 'Button' },
          link: { type: 'text', label: 'Where the button goes' },
        },
        start: { name: 'A plan', price: '$0', note: '', included: 'What it includes', label: '', link: '' },
      },
    },
    start: {
      heading: 'Prices',
      plans: [
        { name: 'First plan', price: '$0', note: 'per month', included: 'What it includes\nOne on each line', label: 'Contact us', link: '/contact' },
        { name: 'Second plan', price: '$0', note: 'per month', included: 'What it includes\nOne on each line', label: 'Contact us', link: '/contact' },
      ],
    },
    draw: ({ heading, plans }) => (
      <section className={`${wide} py-10`}>
        {heading && <h2 className="font-display text-3xl text-balance">{heading}</h2>}
        <ul className="mt-6 grid gap-4 sm:grid-cols-[repeat(auto-fit,minmax(14rem,1fr))]">
          {plans.map((plan, i) => (
            <li key={i} className="flex flex-col rounded-lg border p-5">
              <h3 className="font-medium">{plan.name}</h3>
              <p className="mt-3 font-display text-4xl">{plan.price}</p>
              {plan.note && <p className="mt-1 text-sm text-muted-foreground">{plan.note}</p>}
              <Included lines={plan.included.split('\n').map((text) => text.trim()).filter(Boolean)} />
              {plan.label && (
                <p className="mt-auto pt-6">
                  <Button label={plan.label} link={plan.link} />
                </p>
              )}
            </li>
          ))}
        </ul>
      </section>
    ),
  }),
  questions: block({
    label: 'Questions and answers',
    group: 'Business',
    schema: z.object({
      heading: line(120),
      items: z.array(z.object({ question: line(200), answer: line(2000) })).max(24).default([]),
    }),
    fields: {
      heading: { type: 'text', label: 'Heading' },
      items: {
        type: 'list',
        label: 'Questions',
        item: 'question',
        fields: { question: { type: 'text', label: 'Question' }, answer: { type: 'textarea', label: 'Answer' } },
        start: { question: 'A question customers ask', answer: 'Answer it in a sentence or two.' },
      },
    },
    start: {
      heading: 'Questions and answers',
      items: [
        { question: 'A question customers ask', answer: 'Answer it in a sentence or two.' },
        { question: 'Another question', answer: 'Answer it in a sentence or two.' },
      ],
    },
    draw: ({ heading, items }) => (
      <section className={`${wide} py-10`}>
        {heading && <h2 className="font-display text-3xl text-balance">{heading}</h2>}
        <div className="mt-6 border-b">
          {items.map((item, i) => (
            <details key={i} className="group border-t">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-4 font-medium [&::-webkit-details-marker]:hidden">
                {item.question}
                <span aria-hidden className="text-xl leading-none text-muted-foreground transition-transform group-open:rotate-45">+</span>
              </summary>
              <p className="pb-5 leading-relaxed text-pretty whitespace-pre-line text-muted-foreground">{item.answer}</p>
            </details>
          ))}
        </div>
      </section>
    ),
  }),
  quotes: block({
    label: 'Customer quotes',
    group: 'Business',
    schema: z.object({
      heading: line(120),
      items: z.array(z.object({ quote: line(600), name: line(80), role: line(120) })).max(12).default([]),
    }),
    fields: {
      heading: { type: 'text', label: 'Heading' },
      items: {
        type: 'list',
        label: 'Quotes',
        item: 'name',
        fields: {
          quote: { type: 'textarea', label: 'What they said' },
          name: { type: 'text', label: 'Name' },
          role: { type: 'text', label: 'Who they are: a job, a company, a town' },
        },
        start: { quote: 'Paste a customer’s words here.', name: 'Their name', role: '' },
      },
    },
    start: { heading: 'What customers say', items: [{ quote: 'Paste a customer’s words here.', name: 'Their name', role: '' }] },
    draw: ({ heading, items }) => (
      <section className={`${wide} py-10`}>
        {heading && <h2 className="font-display text-3xl text-balance">{heading}</h2>}
        <div className="mt-6 grid gap-x-8 gap-y-8 sm:grid-cols-[repeat(auto-fit,minmax(18rem,1fr))]">
          {items.map((item, i) => (
            <figure key={i} className="border-l-2 border-primary pl-5">
              <blockquote className="text-lg leading-relaxed text-pretty whitespace-pre-line">{item.quote}</blockquote>
              {(item.name || item.role) && (
                <figcaption className="mt-3 text-sm text-muted-foreground">
                  <span className="font-medium text-foreground">{item.name}</span>
                  {item.name && item.role && ', '}
                  {item.role}
                </figcaption>
              )}
            </figure>
          ))}
        </div>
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

/** The first name in there that no field has, in a list's items too. */
function undeclared(fields: Record<string, FieldSpec>, data: Record<string, unknown>): string | null {
  for (const [name, value] of Object.entries(data)) {
    if (!Object.hasOwn(fields, name)) return `has no field "${name}". Its fields: ${Object.keys(fields).join(', ')}.`
    const field = fields[name]
    if (field.type !== 'list' || !Array.isArray(value)) continue
    for (const item of value) {
      const why = item && typeof item === 'object' ? undeclared(field.fields, item as Record<string, unknown>) : null
      if (why) return `${name} ${why}`
    }
  }
  return null
}

/**
 * What is wrong with a block, for a program that wrote it, or null. A field
 * that doesn't exist is said here, where check() below drops it: a program
 * would never learn its words are not on the page.
 */
export function whyRefused(type: string, data: Record<string, unknown>): string | null {
  const found = Object.hasOwn(blocks, type) ? blocks[type] : undefined
  if (!found) return `there is no block "${type}". There are: ${Object.keys(blocks).join(', ')}.`
  const why = undeclared(found.fields, data)
  if (why) return `${type} ${why}`
  const checked = found.schema.safeParse(data)
  if (checked.success) return null
  const { path, message } = checked.error.issues[0]
  return `${type} ${path.join('.')}: ${message}`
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
