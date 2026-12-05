import 'server-only'
import { BlobError, BlobPreconditionFailedError, get, put } from '@vercel/blob'

export class BlobWriteConflict extends Error {}

export function blobStorageEnabled() {
  return Boolean(process.env.BLOB_STORE_ID || process.env.BLOB_READ_WRITE_TOKEN)
}

export async function readPrivateBlob(path: string) {
  const result = await get(path, {
    access: 'private',
    useCache: false,
    // Use the uncompressed representation's ETag for conditional writes.
    headers: { 'Accept-Encoding': 'identity' },
    abortSignal: AbortSignal.timeout(8000),
  })
  if (!result) return null
  if (!result.stream || !result.blob.etag) throw new Error('Blob storage did not return data with a revision.')
  return {
    body: new Uint8Array(await new Response(result.stream).arrayBuffer()),
    revision: result.blob.etag,
  }
}

export async function writePrivateBlob(path: string, body: Uint8Array | string, revision?: string) {
  try {
    const result = await put(path, typeof body === 'string' ? body : Buffer.from(body), {
      access: 'private',
      addRandomSuffix: false,
      allowOverwrite: revision !== undefined,
      ifMatch: revision,
      abortSignal: AbortSignal.timeout(8000),
    })
    return result.etag
  } catch (error) {
    if (error instanceof BlobPreconditionFailedError ||
        (error instanceof BlobError && revision === undefined && /already exists/i.test(error.message))) {
      throw new BlobWriteConflict('Stored data changed. Reload before saving again.')
    }
    throw error
  }
}
