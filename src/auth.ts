import { createPublicKey, verify, type KeyObject } from 'node:crypto'
import { cache } from '@rsc-kit/core/cache'
import { headers } from '@rsc-kit/core/request'
import { env } from './env'

// Who is at /admin is homeport's to say. homeport.yaml lists /admin under
// protect:, so homeport's edge lets in only the app's team, signed in to
// homeport, and tells the app who they are in Homeport-User: a token
// homeport signs, good for a minute. The edge drops any copy a visitor
// sends; the app checks the signature as well, with the public key homeport
// sets (HOMEPORT_AUTH_PUBLIC_KEY). Taking someone off the team shuts them
// out on their next request.

export interface Member {
  id: string
  name: string
  email: string
  roles: string[]
  /** The AI app acting for them, by name, at /mcp. */
  via?: string
}

const base64 = (text: string) => Buffer.from(text, 'base64url')

let keyFor: { jwk: string; key: KeyObject | null } | undefined
function publicKey(jwk: string | undefined) {
  if (!jwk) return null
  if (keyFor?.jwk !== jwk) {
    let key: KeyObject | null = null
    try {
      key = createPublicKey({ key: JSON.parse(jwk), format: 'jwk' })
    } catch {
      key = null
    }
    keyFor = { jwk, key }
  }
  return keyFor.key
}

/** The member a Homeport-User token names, or null when it isn't one homeport signed, or it's out of date. */
export function memberFrom(token: string | null | undefined, jwk = env.HOMEPORT_AUTH_PUBLIC_KEY, now = Date.now()): Member | null {
  const key = publicKey(jwk)
  const parts = token?.split('.')
  if (!key || key.asymmetricKeyType !== 'ed25519' || parts?.length !== 3) return null
  const [head, body, signature] = parts
  try {
    if (JSON.parse(base64(head).toString()).alg !== 'EdDSA') return null
    if (!verify(null, Buffer.from(`${head}.${body}`), key, base64(signature))) return null
    const claims = JSON.parse(base64(body).toString())
    if (typeof claims.exp !== 'number' || claims.exp * 1000 <= now || typeof claims.sub !== 'string') return null
    const name = typeof claims.name === 'string' && claims.name ? claims.name : String(claims.email ?? 'You')
    const via = typeof claims.via === 'string' && claims.via ? { via: claims.via } : {}
    return { id: claims.sub, name, email: String(claims.email ?? ''), roles: Array.isArray(claims.roles) ? claims.roles.map(String) : [], ...via }
  } catch {
    return null
  }
}

// `bun dev` has no edge in front of it: there, you are the member.
const LOCAL: Member = { id: 'local', name: 'You', email: '', roles: ['owner'] }

/** Who is at /admin, or whose AI app is at /mcp, or null. Looked up once per request. */
export const currentUser = cache(async (): Promise<Member | null> => {
  if (env.NODE_ENV === 'development' && !env.HOMEPORT_AUTH_PUBLIC_KEY) return LOCAL
  return memberFrom((await headers()).get('homeport-user'))
})

/** Where homeport signs a person out of this app's protected paths. */
export const SIGN_OUT = '/__homeport/logout'
