'use client'

import { useSyncExternalStore } from 'react'

const never = () => () => {}

/** A moment in the reader's own time zone, which only their browser knows: in UTC until it says. */
export function When({ at }: { at: string }) {
  const inBrowser = useSyncExternalStore(never, () => true, () => false)
  const text = inBrowser ? new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : `${at.slice(0, 10)} ${at.slice(11, 16)} UTC`
  return <time dateTime={at}>{text}</time>
}
