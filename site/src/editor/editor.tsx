'use client'

import '@puckeditor/core/no-external.css'
import { Button, createUsePuck, Puck, type Config, type Data, type Field } from '@puckeditor/core'
import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import Link from '@rsc-kit/core/Link'
import type { BlockSpec, Content, FieldSpec } from '@/blocks/spec'
import { savePage } from '@/server/editor'
import { DrawingsContext, DrawnBlock } from './drawn-block'
import { dropDraft, keepDraft, readDraft } from './draft'
import { ImageField } from './image-field'

// Puck itself - dragging, the side panels, undo - is the browser's. What is
// on the canvas is not: see drawn-block.tsx.

interface EditedPage {
  id: string
  version: number
  slug: string
  title: string
  description: string
  shareImage: string
  css: string
  published: boolean
  /** When it starts and stops showing, as ISO text; '' for none. */
  publishAt: string
  unpublishAt: string
  noindex: boolean
  content: Content
}
/** The site's settings as the canvas shows them: the same CSS the site gets, its light or dark, its logo. */
export interface Preview {
  css: string
  scheme: string
  logo: string
}
interface Props {
  page: EditedPage
  kinds: Record<string, BlockSpec>
  drawn: { key: string; ui: ReactNode }[]
  uploads: boolean
  preview: Preview
  /** The app's owner: only they change a page's CSS, as with the site's. */
  owner: boolean
}
// shareImage, css: a draft kept before pages had them has none
// publishAt, unpublishAt, noindex: nor one kept before pages had dates
type Settings = {
  title: string
  slug: string
  description: string
  shareImage?: string
  css?: string
  published: boolean
  publishAt?: string
  unpublishAt?: string
  noindex?: boolean
}

/** 2026-12-20T09:00 in this browser's time zone, as an <input type="datetime-local"> shows it, from ISO text. */
function local(iso: string): string {
  const at = iso ? new Date(iso) : null
  if (!at || Number.isNaN(at.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}`
}

/** A moment the editor picks, in its own time zone; kept as ISO text, '' for none. */
function momentField(label: string, help: string): Field {
  return {
    type: 'custom',
    label,
    render: ({ value, onChange }) => (
      <label className="grid gap-2 text-sm">
        <span className="font-medium">{label}</span>
        <span className="flex gap-2">
          <input
            type="datetime-local"
            value={local((value as string | undefined) ?? '')}
            onChange={(event) => onChange(event.target.value ? new Date(event.target.value).toISOString() : '')}
            className="min-w-0 flex-1 rounded-md border border-input bg-transparent px-3 py-1.5"
          />
          {value ? (
            <button type="button" onClick={() => onChange('')} className="rounded-md px-2 text-muted-foreground underline underline-offset-4">
              Clear
            </button>
          ) : null}
        </span>
        <span className="text-muted-foreground">{help}</span>
      </label>
    ),
  }
}

function fieldFor(spec: FieldSpec, uploads: boolean): Field {
  switch (spec.type) {
    case 'choice':
      return { type: 'radio', label: spec.label, options: spec.options }
    case 'list':
      return {
        type: 'array',
        label: spec.label,
        arrayFields: fieldsFor(spec.fields, uploads),
        defaultItemProps: spec.start,
        getItemSummary: (item: Record<string, string>) => item[spec.item] || spec.label,
      } as Field
    case 'image':
      return {
        type: 'custom',
        label: spec.label,
        render: ({ value, onChange }) => <ImageField label={spec.label} value={(value as string | undefined) ?? ''} onChange={onChange} uploads={uploads} />,
      }
    case 'date':
      return {
        type: 'custom',
        label: spec.label,
        render: ({ value, onChange }) => (
          <label className="grid gap-2 text-sm">
            <span className="font-medium">{spec.label}</span>
            <input
              type="date"
              value={(value as string | undefined) ?? ''}
              onChange={(event) => onChange(event.target.value)}
              className="rounded-md border border-input bg-transparent px-3 py-1.5"
            />
          </label>
        ),
      }
    default:
      return { type: spec.type, label: spec.label }
  }
}
const fieldsFor = (fields: Record<string, FieldSpec>, uploads: boolean) =>
  Object.fromEntries(Object.entries(fields).map(([name, spec]) => [name, fieldFor(spec, uploads)]))

function configOf(kinds: Record<string, BlockSpec>, uploads: boolean, preview: Preview): Config {
  const groups = new Map<string, string[]>()
  for (const [type, { group }] of Object.entries(kinds)) groups.set(group, [...(groups.get(group) ?? []), type])
  return {
    categories: Object.fromEntries([...groups].map(([title, components]) => [title, { title, components }])),
    components: Object.fromEntries(
      Object.entries(kinds).map(([type, spec]) => [
        type,
        {
          label: spec.label,
          fields: fieldsFor(spec.fields, uploads),
          defaultProps: spec.start,
          render: (props) => <DrawnBlock type={type} spec={spec} props={props} />,
        },
      ]),
    ),
    root: {
      fields: {
        title: { type: 'text', label: 'Title' },
        slug: { type: 'text', label: 'Address (home is the front page)' },
        description: { type: 'textarea', label: 'Description, for search engines' },
        shareImage: fieldFor({ type: 'image', label: 'Share image, when this page is shared (the site’s otherwise)' }, uploads),
        css: { type: 'textarea', label: 'CSS for this page, after the site’s (the owner’s to change)' },
        published: {
          type: 'radio',
          label: 'Who can see it',
          options: [
            { label: 'Everyone', value: true },
            { label: 'Only you', value: false },
          ],
        },
        publishAt: momentField('Show from', 'Blank: as soon as it is for everyone.'),
        unpublishAt: momentField('Stop showing at', 'Blank: it keeps showing.'),
        noindex: {
          type: 'radio',
          label: 'Search engines',
          options: [
            { label: 'Can list it', value: false },
            { label: 'Leave it out', value: true },
          ],
        },
      },
      // the frame src/site/look.tsx gives a page, so the canvas is the page
      render: ({ children }: { children: ReactNode }) => (
        <main className="site min-h-dvh pb-20" data-scheme={preview.scheme}>
          {preview.logo && (
            <header className="site-header mx-auto flex w-full max-w-3xl px-5 pt-8">
              <img src={preview.logo} alt="" className="site-logo h-9 w-auto" />
            </header>
          )}
          {children}
        </main>
      ),
    },
  } as Config
}

const usePage = createUsePuck()
/** What is compared to know whether there is anything to save. */
const written = ({ root, content }: Pick<Data, 'root' | 'content'>) => JSON.stringify([root.props, content])

interface Saving {
  said: { text: string; bad?: boolean; discard?: boolean } | null
  saving: boolean
  edited: boolean
  live: { slug: string; published: boolean; showing?: boolean }
  save: (data: Data) => void
  discard: () => void
}
const SavingContext = createContext<Saving | null>(null)

/** The top right corner: leave, look at the page, save it. */
function Actions() {
  const { said, saving, edited, live, save, discard } = useContext(SavingContext)!
  const data = usePage((puck) => puck.appState.data)
  return (
    <>
      {said && <span role="status" className={`max-w-sm text-sm ${said.bad ? 'text-destructive' : 'text-muted-foreground'}`}>{said.text}</span>}
      {said?.discard && (
        <button type="button" onClick={discard} className="rounded-md px-3 py-1.5 text-sm underline underline-offset-4">
          Discard them
        </button>
      )}
      {/* Unsaved changes stay in this browser (draft.ts): leaving loses nothing. */}
      <Link href="/admin/pages" className="rounded-md px-3 py-1.5 text-sm">
        Close
      </Link>
      {live.published && live.showing !== false && (
        <a href={live.slug === 'home' ? '/' : `/${live.slug}`} target="_blank" rel="noreferrer" className="rounded-md border px-3 py-1.5 text-sm">View</a>
      )}
      <Button onClick={() => save(data)} disabled={!edited || saving} loading={saving}>Save</Button>
    </>
  )
}
/**
 * The site's theme and custom CSS, in the canvas alone: Puck draws it in an
 * iframe, so they style the page being edited and never the admin around it.
 */
const PreviewContext = createContext('')
function Canvas({ children, document }: { children: ReactNode; document?: Document }) {
  const site = useContext(PreviewContext)
  // this page's own, as it is typed: after the site's, as the page has it
  const own = usePage((puck) => (puck.appState.data.root.props as Partial<Settings> | undefined)?.css ?? '')
  const css = own ? `${site}\n${own}` : site
  useEffect(() => {
    if (!document || !css) return
    const style = document.createElement('style')
    style.dataset.siteLook = ''
    style.textContent = css
    document.head.append(style)
    return () => style.remove()
  }, [document, css])
  return <>{children}</>
}
const overrides = { headerActions: Actions, iframe: Canvas }

const never = () => () => {}

/**
 * The editor is drawn in the browser alone: it starts from what this browser
 * kept of the page (draft.ts), which the server can't know.
 */
export function Editor(props: Props) {
  const inBrowser = useSyncExternalStore(never, () => true, () => false)
  return inBrowser ? <Editing {...props} /> : <p className="grid h-full place-items-center text-muted-foreground">Opening the editor…</p>
}

/** The page, or the draft this browser kept for it: what Puck starts from. */
function opening(page: EditedPage, owner: boolean) {
  const { title, slug, description, shareImage, css, published, publishAt, unpublishAt, noindex } = page
  // who may change the CSS is who is editing now, whatever a draft says
  const readOnly = { css: !owner }
  const opened = { root: { props: { title, slug, description, shareImage, css, published, publishAt, unpublishAt, noindex }, readOnly }, content: page.content } as Data
  const draft = readDraft(localStorage, page.id, { root: { props: opened.root.props }, content: opened.content })
  if (!draft) return { opened, data: opened, version: page.version, said: null }
  const since = draft.version === page.version ? '' : ' The page has been saved somewhere else since.'
  const kept = draft.data as Data
  return {
    opened,
    data: { ...opened, ...kept, root: { ...kept.root, readOnly } } as Data,
    // saved against the version it started from: a newer save is never overwritten
    version: draft.version,
    said: { text: `Restored unsaved changes from ${new Date(draft.at).toLocaleString()}.${since}`, discard: true },
  }
}

function Editing({ page, kinds, drawn, uploads, preview, owner }: Props) {
  const [drawings] = useState(() => new Map(drawn.map(({ key, ui }) => [key, ui])))
  const [config] = useState(() => configOf(kinds, uploads, preview))
  const [first] = useState(() => opening(page, owner))
  const { opened } = first
  const [live, setLive] = useState<{ version: number; slug: string; published: boolean; showing?: boolean }>({ version: first.version, slug: page.slug, published: page.published })
  const [kept, setKept] = useState(() => written(opened))
  const [now, setNow] = useState(() => written(first.data))
  const [saving, setSaving] = useState(false)
  const [said, setSaid] = useState<Saving['said']>(first.said)
  // Puck reads `data` once: a new round draws it again from `data`.
  const [start, setStart] = useState({ data: first.data, round: 0 })
  const edited = now !== kept

  function discard() {
    dropDraft(localStorage, page.id)
    setLive((was) => ({ ...was, version: page.version }))
    setStart(({ round }) => ({ data: opened, round: round + 1 }))
    setNow(written(opened))
    setSaid(null)
  }

  async function save(data: Data) {
    const { title, slug, description, shareImage, css, published, publishAt, unpublishAt, noindex } = data.root.props as unknown as Settings
    setSaving(true)
    setSaid(null)
    try {
      const answer = await savePage({ id: page.id, version: live.version, title, slug, description, shareImage: shareImage ?? '', css: css ?? '', published, publishAt: publishAt ?? '', unpublishAt: unpublishAt ?? '', noindex: noindex ?? false, content: data.content as Content })
      const { saved, refused } = answer.data ?? {}
      if (saved) {
        dropDraft(localStorage, page.id)
        setLive(saved)
        setKept(written(data))
        setSaid({ text: saved.published ? (saved.showing ? 'Saved and live' : 'Saved, and shown between its dates') : 'Saved' })
      } else {
        const wrong = Object.values(answer.validationErrors ?? {}).flat()[0]
        setSaid({ text: refused ?? wrong ?? answer.serverError ?? 'Not saved. Try again.', bad: true })
      }
    } catch {
      setSaid({ text: 'Not saved. Check your connection and try again.', bad: true })
    }
    setSaving(false)
  }

  return (
    <DrawingsContext value={drawings}>
      <PreviewContext value={preview.css}>
        <SavingContext value={{ said, saving, edited, live, save: (data) => void save(data), discard }}>
          <Puck
            key={start.round}
            config={config}
            data={start.data}
            headerTitle={page.title}
            height="100dvh"
            overrides={overrides}
            onChange={(data) => {
              const text = written(data)
              if (text === now) return
              setNow(text)
              setSaid(null)
              if (text === kept) dropDraft(localStorage, page.id)
              else keepDraft(localStorage, page.id, live.version, { root: { props: data.root.props }, content: data.content })
            }}
          />
        </SavingContext>
      </PreviewContext>
    </DrawingsContext>
  )
}
