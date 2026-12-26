import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { When } from '../src/admin/when'

// Bun and a browser word the same locale's date differently, and React draws
// the page again when the two texts differ: the first text uses neither.
test('a moment starts as the same words on the server and in every browser', () => {
  expect(renderToStaticMarkup(<When at="2026-12-26T11:17:42.000Z" />)).toBe('<time dateTime="2026-12-26T11:17:42.000Z">2026-12-26 11:17 UTC</time>')
})
