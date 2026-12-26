import { CopyObjectCommand, DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client, S3ServiceException } from '@aws-sdk/client-s3'
import { ActionValidationError } from '@rsc-kit/core/action'
import { acceptsStored, sniff, type Storage } from '@rsc-kit/press'
import { env } from '@/env'

// Images go straight from the browser to the bucket, under rsc-tmp/ - which
// homeport empties by itself - and are copied out once their bytes have been
// checked. https://docs.rsc-kit.dev/guides/admin/uploads/

export const IMAGES = 'image/png,image/jpeg,image/webp,image/gif,image/avif'
export const LARGEST = 20 * 1024 * 1024

type Vars = Record<string, string | undefined>

/**
 * The public bucket in these variables, or null: the names homeport sets for
 * public storage. Never a private bucket's plain AWS_ ones, whose files must
 * not be linked to.
 */
export function bucketOf(vars: Vars) {
  const v = (n: string) => vars[`AWS_PUBLIC_${n}`] || undefined
  const [bucket, endpoint, accessKeyId, secretAccessKey, url] = ['BUCKET', 'ENDPOINT', 'ACCESS_KEY_ID', 'SECRET_ACCESS_KEY', 'URL'].map(v)
  if (!bucket || !endpoint || !accessKeyId || !secretAccessKey || !url) return null
  return { bucket, endpoint, region: v('DEFAULT_REGION') ?? 'auto', accessKeyId, secretAccessKey, url: url.replace(/\/+$/, '') }
}

let found: ReturnType<typeof bucketOf> | undefined
const conf = () => (found ??= bucketOf(env as Vars))

/** Whether this app has a bucket that can serve what is put in it. */
export const hasBucket = () => conf() !== null

let made: S3Client | undefined
const s3 = () => {
  const c = conf()!
  return (made ??= new S3Client({
    region: c.region,
    endpoint: c.endpoint,
    forcePathStyle: true,
    credentials: { accessKeyId: c.accessKeyId, secretAccessKey: c.secretAccessKey },
  }))
}

const base = () => conf()!.url
const FOR_GOOD = 'public, max-age=31536000, immutable'

/** Keeps a picture the app has in hand, and answers its address - or null: it isn't one. */
export async function keepPicture(bytes: Uint8Array<ArrayBuffer>): Promise<string | null> {
  const start = new Blob([bytes.subarray(0, 64)])
  const type = await sniff(start)
  if (!type || bytes.length > LARGEST || !(await acceptsStored(IMAGES, start))) return null
  const key = `uploads/${crypto.randomUUID()}`
  await s3().send(new PutObjectCommand({ Bucket: conf()!.bucket, Key: key, Body: bytes, ContentType: type, CacheControl: FOR_GOOD }))
  return `${base()}/${key}`
}

export const bucket = {
  presign() {
    const key = `rsc-tmp/${crypto.randomUUID()}`
    const url = Bun.s3.presign(key, {
      method: 'PUT',
      expiresIn: 600,
      bucket: conf()!.bucket,
      endpoint: conf()!.endpoint,
      region: conf()!.region,
      accessKeyId: conf()!.accessKeyId,
      secretAccessKey: conf()!.secretAccessKey,
    })
    return { key, url }
  },

  async claim(key, { field, accept = IMAGES, maxSize = LARGEST }) {
    const refused = () => new ActionValidationError({ [field]: ['Choose another file: a PNG, JPEG, WebP, GIF or AVIF up to 20 MB.'] })
    const kept = `uploads/${crypto.randomUUID()}`
    try {
      // The first bytes, the size and the ETag in one answer: they are of the
      // same file, and the copy below is of that file or of nothing.
      const sent = await s3().send(new GetObjectCommand({ Bucket: conf()!.bucket, Key: key, Range: 'bytes=0-63' }))
      const start = new Blob([await sent.Body!.transformToByteArray() as Uint8Array<ArrayBuffer>])
      const size = Number(sent.ContentRange?.split('/')[1])
      if (!(size <= maxSize) || !(await acceptsStored(accept, start))) throw refused()
      await s3().send(
        new CopyObjectCommand({
          Bucket: conf()!.bucket,
          Key: kept,
          CopySource: `${conf()!.bucket}/${key}`,
          CopySourceIfMatch: sent.ETag,
          MetadataDirective: 'REPLACE',
          ContentType: (await sniff(start)) ?? 'application/octet-stream',
          CacheControl: FOR_GOOD,
        }),
      )
    } catch (error) {
      // Never sent, replaced since it was checked, or empty.
      if (error instanceof S3ServiceException && [404, 412, 416].includes(error.$metadata.httpStatusCode ?? 0)) throw refused()
      throw error
    }
    return `${base()}/${kept}`
  },

  async remove(url) {
    if (!url.startsWith(`${base()}/uploads/`)) return
    await s3().send(new DeleteObjectCommand({ Bucket: conf()!.bucket, Key: url.slice(base().length + 1) }))
  },
} satisfies Storage
