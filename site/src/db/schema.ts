import { sql } from 'drizzle-orm'
import { bigint, boolean, check, integer, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core'
import type { Content } from '@/blocks/spec'

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow()

/** One page: its address, what search engines are told, and its blocks. */
export const pages = pgTable('pages', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** Its address without the leading slash; `home` is served at /. */
  slug: text('slug').notNull().unique(),
  title: text('title').notNull(),
  description: text('description').notNull().default(''),
  /** The picture a shared link to it shows, over the site's own; '' for the site's. */
  shareImage: text('share_image').notNull().default(''),
  /** The owner's CSS for this page alone, after the site's. */
  css: text('css').notNull().default(''),
  published: boolean('published').notNull().default(false),
  /** A published page is shown from here on; null: as soon as it is published. */
  publishAt: timestamp('publish_at', { withTimezone: true }),
  /** And no longer from here on; null: until it is unpublished. */
  unpublishAt: timestamp('unpublish_at', { withTimezone: true }),
  /** Ask search engines to leave it out. */
  noindex: boolean('noindex').notNull().default(false),
  content: jsonb('content').$type<Content>().notNull(),
  /** One more on every save, so a save over someone else's is refused. */
  version: integer('version').notNull().default(1),
  createdAt: createdAt(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
})

/** One email from a sign-up block. An address is kept once, lowercased. */
export const signups = pgTable('signups', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: text('email').notNull().unique(),
  createdAt: createdAt(),
})

/** What a visitor sent with a contact form. */
export const messages = pgTable('messages', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  email: text('email').notNull(),
  message: text('message').notNull(),
  createdAt: createdAt(),
})

/** An image in the bucket, to pick again in the editor. */
export const images = pgTable('images', {
  id: uuid('id').primaryKey().defaultRandom(),
  url: text('url').notNull().unique(),
  name: text('name').notNull(),
  createdAt: createdAt(),
})

/**
 * How the whole site looks and introduces itself: one row, made on the first
 * save. Until then the site has the template's own look (src/site/settings.ts).
 */
export const settings = pgTable(
  'settings',
  {
    id: text('id').primaryKey().default('site'),
    name: text('name').notNull().default(''),
    logo: text('logo').notNull().default(''),
    favicon: text('favicon').notNull().default(''),
    shareImage: text('share_image').notNull().default(''),
    accent: text('accent').notNull().default(''),
    font: text('font').notNull().default('default'),
    radius: text('radius').notNull().default('default'),
    scheme: text('scheme').notNull().default('system'),
    css: text('css').notNull().default(''),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check('settings_one_row', sql`${t.id} = 'site'`)],
)

/**
 * When something last ran: the schedule's drain (src/site/schedule.ts) keeps
 * the moment it looked up to, so each date is acted on once.
 */
export const marks = pgTable('marks', {
  name: text('name').primaryKey(),
  at: timestamp('at', { withTimezone: true }).notNull(),
})

/** One-off facts about this site: that its first page was made. */
export const facts = pgTable('facts', { name: text('name').primaryKey(), createdAt: createdAt() })

/** What changed and when, shared by every copy of the app (src/versions.ts). */
export const rscVersions = pgTable('rsc_versions', {
  name: text('name').primaryKey(),
  version: bigint('version', { mode: 'number' }).notNull(),
})

export type Page = typeof pages.$inferSelect
export type Signup = typeof signups.$inferSelect
export type Message = typeof messages.$inferSelect
export type Image = typeof images.$inferSelect
