# Site

A website with an admin panel and a visual page editor. A
[homeport](https://homeport.sh) template: created from the dashboard with its
database, live in under a minute. It starts as a business site (a home page, a
contact page and a menu), a waitlist, a coming-soon page or a blank one.

To change the code of a site you made from it, open your app's Settings on
homeport and follow **Own the code**: you make a copy of this repository, and
your site builds from the copy from then on. Its pages, sign-ups and images
stay where they are.

- `/`, `/about`, `/pricing/teams`: the pages made in the admin. Rendered on
  their first visit and kept by the edge (`revalidate`), so a visit doesn't
  wake the app. Saving a page replaces its kept copy, on every copy of the app.
- `/admin`: pages, site settings, sign-ups (with a CSV export) and images, open to your
  homeport team alone: `protect: [/admin]` in homeport.yaml. homeport signs
  you in and tells the app who you are (`Homeport-User`); there is no
  password of the app's own. Taking someone off the team shuts them out.
- `/mcp`: where a team member's own AI app works on the site, once they connect
  it. Also under `protect:`.
- `./app migrate` creates the tables and, the first time, the first pages;
  homeport runs it before each release.

## The editor

The canvas shows what the site will show, because the same server components
draw both. Opening a page draws its blocks on the server, along with one of
each kind, so dropping a block asks for nothing. A change is drawn again on
the server and replaces the block when it arrives; undo finds the old drawing
still there. What runs in the browser is [Puck](https://puckeditor.com)'s
dragging and side panels. No block's code is sent to a browser, in the editor
or on the site.

### Changes that wait, and earlier versions

A page that is on the site has two ways to save. **Put live** shows visitors
the change at once. **Save for later** keeps it beside the page: visitors see
the page as it was, the list says "changes waiting", and **Preview** shows it
to the team, with **Put live** and **Discard**.

Each time what visitors see changes, the page as it was is kept: the last 20,
under **History** in the editor. Look at one and bring it back; its address
and who can see it stay as they are now. An image deleted since is missing
from it.

### Connect your AI

`/admin/connect` connects Claude, or another AI app that takes a connector
address, to the site. It can read the pages, make new ones, change text,
blocks, CSS, the menu and the look, and copy in a picture from a public web
address. Everything it changes waits, like **Save for later**: a person looks
at the preview and presses **Put live**. It has no way to put a page live,
delete anything, or read messages and sign-ups, and custom CSS stays the
owner's. homeport signs the person in and gives the AI app its key;
**Disconnect** is in the app's Settings there.

The tools are in `src/mcp/server.ts`. They call what the editor calls, so a new
block is there for the AI as soon as it is in `src/blocks/index.tsx`.

### Adding a block

Add it to `src/blocks/index.tsx`: a label, a schema for its data, the fields
that edit it, what it starts as, and `draw`, a server component. It can be
async and read the database. Nothing else changes: the editor, the site and
the save all read that list.

## Site settings

`/admin/settings` sets how every page looks and the card a shared link shows:
the site's name (after each page's title), logo, favicon, share image (the
picture for a shared link, 1200 × 630), accent colour, font (Geist, Inter,
Source Serif 4, Geist Mono; served from the app, no Google Fonts), corner
roundness and light / dark / system. A page can have its own share image,
set in the editor beside its title and description.

They are saved as a page is: **Put live** changes every page at once (the
kept copies at the edge are replaced), and **Save for later** keeps the
changes for the team, with a **Preview** on any page. The last 20 are under
**History**, to look at and bring back. A page's own preview shows the site's
look as it is now, not the one that waits.

**Menu and footer**: up to eight links each, to a page of the site or to any
address, and a few lines of text in the footer. A link to a page follows it
when its address changes, and is left out while the page isn't showing. With
neither set, pages are as they were.

The theme becomes CSS variables (`--primary`, `--radius`, `--site-font`) in a
`<style>` after the app's stylesheet. **Custom CSS** goes after that, so it
wins. Only the app's owner can change it; the rest of the team sees it. A
colour that should change with light or dark is `light-dark(light, dark)` -
it follows the setting, and the visitor's device when it's left to them:

```css
html:root { --background: light-dark(oklch(.99 .002 200), oklch(.15 .015 220)) }
```

A page can have CSS of its own too: **CSS for this page**, in the editor beside
its title. It is on that page alone, after the site's, and shows on the canvas
as it is typed. Like the site's, only the owner changes it.

Hook it on these classes:

| Class | |
|---|---|
| `main.site` | each page; `data-scheme` is `system`, `light` or `dark` |
| `.site-header`, `.site-logo`, `.site-name` | the bar at the top, when there's a logo or a menu; the site's name stands in for a missing logo |
| `.site-menu`, `.site-footer`, `.site-footer-links` | the menu, the footer and its links |
| `.site-hero` | a heading block |
| `.site-hero .highlight` | the words a heading block sets to stand out (in the accent colour until styled) |
| `.site-text` | a text block |
| `.site-features` | a points block |
| `.site-prices`, `.site-questions`, `.site-quotes` | prices, questions and answers, customer quotes |
| `.site-image` | an image block |
| `.site-signup` | the sign-up form |
| `.site-button` | a button |
| `.site-opening` | an opening date |

For example, a teal glow behind the heading and points as pills:

```css
.site-hero { position: relative }
.site-hero::before {
  content: ''; position: absolute; inset: -6rem -4rem auto; height: 18rem;
  background: radial-gradient(closest-side, oklch(0.7 0.14 190 / 0.35), transparent);
  filter: blur(40px); z-index: -1;
}
.site-features li { border: 1px solid var(--border); border-radius: 999px; padding: .25rem .75rem }
```

## Settings

| Variable | |
|---|---|
| `DATABASE_URL` | set by homeport with the app's database |
| `RSC_SIGNING_SECRET` | set by homeport; signs uploads and draft mode |
| `HOMEPORT_AUTH_PUBLIC_KEY` | set by homeport; checks who is at `/admin`. Unset under `bun dev`, you are let in |
| `SITE_TITLE`, `SITE_TAGLINE` | the first page's heading and the line under it |
| `APP_URL` | the site's address, e.g. `https://acme.com`. homeport sets it to the app's main domain; set your own to override. Gives a shared link its `og:url` |
| `SITE_LAYOUT` | what the site starts as: `business`, `waitlist`, `coming-soon`, `blank` |
| `AWS_PUBLIC_*` | a public bucket for images, set by homeport when you add public storage (Storage tab). Without it, an image is given by its address |

## Working on it

```sh
bun install
createdb site && cp .env.example .env     # then fill in RSC_SIGNING_SECRET
bun run build && bun .output/server/commands.mjs migrate
bun run dev
createdb site_test && bun run check       # tests use TEST_DATABASE_URL or site_test
```

A schema change: edit `src/db/schema.ts`, then `bunx --bun drizzle-kit generate`.
