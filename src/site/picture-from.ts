import { request } from 'node:https'
import { lookup } from 'node:dns/promises'
import { BlockList, isIP } from 'node:net'

// Copies a picture from an address someone else chose, so the address is
// never trusted: https only, never a private network's, and the connection
// goes to the very address that was checked - a name that answers
// differently the second time is not asked a second time.

const PRIVATE = new BlockList()
for (const range of [
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24',
  '192.88.99.0/24', '192.168.0.0/16', '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/4', '240.0.0.0/4',
]) {
  const [net, bits] = range.split('/')
  PRIVATE.addSubnet(net, Number(bits), 'ipv4')
}
// IPv6 has one public range; these parts of it are not, or lead back to an IPv4 address
const PUBLIC6 = new BlockList()
PUBLIC6.addSubnet('2000::', 3, 'ipv6')
for (const [net, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) PRIVATE.addSubnet(net, bits, 'ipv6')

/** Whether an address is one anyone on the internet could reach. */
export function isPublicAddress(address: string): boolean {
  const kind = isIP(address)
  if (kind === 4) return !PRIVATE.check(address, 'ipv4')
  return kind === 6 && PUBLIC6.check(address, 'ipv6') && !PRIVATE.check(address, 'ipv6')
}

export type Address = { address: string; family: number }
interface Answer {
  status: number
  location?: string
  body: Uint8Array<ArrayBuffer>
}
/** How it is asked for: the tests stand in for the network here. */
export interface Net {
  resolve(host: string): Promise<Address[]>
  get(url: URL, to: Address, most: number, signal: AbortSignal): Promise<Answer>
}

const TOO_LARGE = 'That picture is larger than 20 MB.'
class Refused extends Error {}

const internet: Net = {
  resolve: (host) => lookup(host, { all: true }),
  get: (url, to, most, signal) =>
    new Promise((done, fail) => {
      const asked = request(
        url,
        {
          signal,
          headers: { accept: 'image/*', 'user-agent': 'homeport-site' },
          // the checked address, whatever the name says by now
          lookup: (_host, options, answer) => (options.all ? answer(null, [to]) : answer(null, to.address, to.family)),
        },
        (response) => {
          const status = response.statusCode ?? 0
          const parts: Uint8Array[] = []
          let size = 0
          if (status !== 200) {
            response.destroy()
            done({ status, location: response.headers.location, body: new Uint8Array() })
            return
          }
          response.on('data', (part: Uint8Array) => {
            size += part.length
            if (size > most) {
              response.destroy()
              fail(new Refused(TOO_LARGE))
            } else parts.push(part)
          })
          response.on('end', () => done({ status, body: new Uint8Array(Buffer.concat(parts)) }))
          response.on('error', fail)
        },
      )
      asked.on('error', fail)
      asked.end()
    }),
}

/** The bytes at a public https address, or why not. What they are is checked where they are kept (storage.ts). */
export async function pictureFrom(address: string, most: number, net: Net = internet, within = 20_000): Promise<{ bytes: Uint8Array<ArrayBuffer> } | { refused: string }> {
  const signal = AbortSignal.timeout(within)
  // looking a name up can't be stopped, only no longer waited for
  const late = new Promise<never>((_, fail) => signal.addEventListener('abort', () => fail(signal.reason), { once: true }))
  late.catch(() => {})
  let at = address
  try {
    for (let hop = 0; hop < 4; hop++) {
      const url = URL.canParse(at) ? new URL(at) : null
      if (url?.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return { refused: 'The picture needs a full public address, starting https://.' }
      const host = url.hostname.replace(/^\[|\]$/g, '')
      const found = isIP(host) ? [{ address: host, family: isIP(host) }] : await Promise.race([net.resolve(host), late])
      // one private answer is enough to refuse: which would be used is not ours to say
      if (found.length === 0 || !found.every((one) => isPublicAddress(one.address))) return { refused: 'That address is not on the public internet.' }
      const { status, location, body } = await net.get(url, found.find(({ family }) => family === 4) ?? found[0], most, signal)
      if (status === 200) return { bytes: body }
      if (![301, 302, 303, 307, 308].includes(status) || !location) return { refused: `That address answered ${status}, not a picture.` }
      at = URL.canParse(location, url) ? new URL(location, url).href : ''
    }
    return { refused: 'That address leads on to too many others.' }
  } catch (error) {
    return { refused: error instanceof Refused ? error.message : 'The picture could not be fetched from there.' }
  }
}
