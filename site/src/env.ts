import * as z from 'zod'
import { createEnv } from '@t3-oss/env-core'

// Every variable the app reads, checked once when the server starts. Server
// code imports `env` from here, never process.env.
const processEnv: Record<string, string | undefined> = typeof process === 'undefined' ? {} : process.env

export const env = createEnv({
  server: {
    NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
    // The Postgres the pages and sign-ups are kept in.
    DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\//, 'must be a postgres:// url'),
    // Signs uploads and draft mode. homeport sets it.
    RSC_SIGNING_SECRET: z.string().min(16),
    // What Homeport-User is checked with (auth.ts): homeport sets it on an
    // app that protects a path. Missing, /admin opens to no one - except
    // under `bun dev`, which has no edge in front of it.
    HOMEPORT_AUTH_PUBLIC_KEY: z.string().optional(),
    // What the first page starts as: read once, when the tables are made.
    SITE_TITLE: z.string().trim().min(1).max(80).default('Something new is coming'),
    SITE_TAGLINE: z.string().trim().max(200).default('Leave your email and we will tell you the day it opens.'),
    // The site's address, https://example.com: the root layout's metadataBase,
    // so a shared link names the page (og:url). homeport sets it.
    APP_URL: z.url().optional(),
    SITE_LAYOUT: z.enum(['waitlist', 'coming-soon', 'blank']).default('waitlist'),
    // A public bucket for images: homeport sets these when one is attached
    // (Storage, Public storage). Without it the editor takes an image's
    // address instead of a file.
    AWS_PUBLIC_BUCKET: z.string().optional(),
    AWS_PUBLIC_ENDPOINT: z.url().optional(),
    AWS_PUBLIC_DEFAULT_REGION: z.string().optional(),
    AWS_PUBLIC_ACCESS_KEY_ID: z.string().optional(),
    AWS_PUBLIC_SECRET_ACCESS_KEY: z.string().optional(),
    // Where the bucket's files are served from.
    AWS_PUBLIC_URL: z.url().optional(),
    // Tells homeport the schedule changed, so it drains it (src/site/schedule.ts)
    // without waiting for its next look. homeport sets it.
    HOMEPORT_QUEUE_KICK_URL: z.url().optional(),
  },
  clientPrefix: 'VITE_',
  client: {},
  runtimeEnv: { ...processEnv, ...import.meta.env },
  emptyStringAsUndefined: true,
  // The build (package.json) sets SKIP_ENV_VALIDATION=1: homeport builds
  // without the running app's variables, and a template's build is shared by
  // every app made from it. The server checks them when it starts
  // (instrumentation.ts).
  skipValidation: !!processEnv.SKIP_ENV_VALIDATION,
})
