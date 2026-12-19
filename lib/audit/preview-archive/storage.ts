import { createHash } from 'node:crypto'
import { promisify } from 'node:util'
import { brotliCompress, brotliDecompress, constants } from 'node:zlib'
import { deletePrivateObject, getPrivateObjectBytes, putPrivateObject } from '@/lib/storage/r2'
import type { PreviewArchive } from '@prisma/client'
import { parseEvidence } from './evidence'

const compress = promisify(brotliCompress)
const decompress = promisify(brotliDecompress)
const MAX_BYTES = 16 * 1024 * 1024
export const archiveSelect = { id: true, digest: true, byteLength: true } as const
export type ArchiveRef = Pick<PreviewArchive, keyof typeof archiveSelect>
export type ArchiveStore = typeof privateArchives

function key(id: string) {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error('Invalid preview object ID')
  return 'private-preview/v1/' + id + '.br'
}

export const privateArchives = {
  put: (id: string, bytes: Buffer, signal?: AbortSignal) =>
    putPrivateObject(key(id), bytes, 'application/octet-stream', { signal }),
  read: (ref: ArchiveRef, signal?: AbortSignal) =>
    getPrivateObjectBytes(key(ref.id), { expectedBytes: ref.byteLength, signal }),
  remove: (id: string, signal?: AbortSignal) => deletePrivateObject(key(id), { signal }),
}

export function digest(bytes: Buffer) {
  return createHash('sha256').update(bytes).digest('hex')
}

export async function pack(body: string) {
  if (Buffer.byteLength(body) > MAX_BYTES) throw new Error('Preview exceeds archive budget')
  return compress(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 6 } })
}

export async function readVerified(ref: ArchiveRef, store: ArchiveStore, signal?: AbortSignal) {
  const bytes = await store.read(ref, signal)
  if (!bytes || bytes.length !== ref.byteLength || digest(bytes) !== ref.digest)
    throw new Error('Private preview failed verification')
  return bytes
}

export class PreviewUnavailable extends Error {
  constructor() { super('The original check is temporarily unavailable. Please try again.') }
}

export async function downloadEvidence(ref: ArchiveRef, auditId: string, url: string, store = privateArchives) {
  try {
    const bytes = await readVerified(ref, store)
    const body = await decompress(bytes, { maxOutputLength: MAX_BYTES })
    return parseEvidence(body.toString('utf8'), auditId, url)
  } catch {
    throw new PreviewUnavailable()
  }
}
