import { generateKeyPairSync, sign } from 'node:crypto'

// What homeport's edge does for /admin (protect: in homeport.yaml): a key
// pair like the control plane's, its public half as the app is given it
// (HOMEPORT_AUTH_PUBLIC_KEY), and Homeport-User tokens signed with the other.

const pair = generateKeyPairSync('ed25519')
const other = generateKeyPairSync('ed25519')

export const publicKey = JSON.stringify({ ...pair.publicKey.export({ format: 'jwk' }), alg: 'EdDSA', use: 'sig' })

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')

interface Claims {
  sub?: string
  email?: string
  name?: string
  roles?: string[]
  exp?: number
  via?: string
}

/** A Homeport-User token: by default a team member's, good for a minute. */
export function homeportUser(claims: Claims = {}, { key = pair.privateKey, alg = 'EdDSA' } = {}) {
  const body = {
    iss: 'https://app.homeport.sh',
    aud: 'the-app',
    sub: 'u-1',
    email: 'ada@example.com',
    name: 'Ada',
    roles: ['owner'],
    exp: Math.floor(Date.now() / 1000) + 60,
    ...claims,
  }
  const signed = `${b64({ alg, typ: 'JWT' })}.${b64(body)}`
  return `${signed}.${sign(null, Buffer.from(signed), key).toString('base64url')}`
}

/** One signed with a key that isn't homeport's. */
export const strangerUser = () => homeportUser({}, { key: other.privateKey })
