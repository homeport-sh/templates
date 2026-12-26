'use client'

import { useState } from 'react'

/** An address to paste somewhere else, with a button that copies it. */
export function CopyAddress({ address }: { address: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="flex gap-2">
      <input readOnly aria-label="Your site’s address for AI apps" value={address} onFocus={(event) => event.target.select()} className="min-w-0 flex-1 rounded-md border bg-transparent px-3 py-1.5 font-mono text-sm" />
      <button
        type="button"
        onClick={() => void navigator.clipboard.writeText(address).then(() => setCopied(true))}
        className="rounded-md border px-3 py-1.5 text-sm"
      >
        <span aria-live="polite">{copied ? 'Copied' : 'Copy'}</span>
      </button>
    </div>
  )
}
