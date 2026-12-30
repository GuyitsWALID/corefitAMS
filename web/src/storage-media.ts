import type { SupabaseClient } from '@supabase/supabase-js'
import { humanizeError } from './i18n'

export type MediaKind = 'athlete_photo' | 'consent_evidence' | 'temp_id_doc'
export type StoragePurpose =
  | 'profile_photo'
  | 'photo_replacement'
  | 'consent_form'
  | 'assent_form'
  | 'school_id'
  | 'government_id'

const PHOTO_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])
const DOC_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
const MAX_PHOTO_BYTES = 5 * 1024 * 1024
const MAX_DOC_BYTES = 10 * 1024 * 1024

export interface MediaUploadResult {
  storageObjectId: string | null
  bucket: string
  objectPath: string
  fileRef: string
  fileName: string
  signedUrl: string | null
}

export function validateMediaFile(file: File, kind: MediaKind): string | null {
  const allowed = kind === 'athlete_photo' ? PHOTO_MIME_TYPES : DOC_MIME_TYPES
  const maxBytes = kind === 'athlete_photo' ? MAX_PHOTO_BYTES : MAX_DOC_BYTES
  if (file.type && !allowed.has(file.type)) {
    return kind === 'athlete_photo'
      ? 'Unsupported photo format. Use JPEG, PNG, or WebP.'
      : 'Unsupported document format. Use PDF, JPEG, PNG, or WebP.'
  }
  if (file.size > maxBytes) {
    return kind === 'athlete_photo'
      ? 'Photo exceeds 5 MB limit.'
      : 'Document exceeds 10 MB limit.'
  }
  return null
}

function defaultBucketFor(kind: MediaKind): string {
  if (kind === 'athlete_photo') return 'athlete-photos'
  if (kind === 'consent_evidence') return 'consent-evidence'
  return 'id-verification-temp'
}

function defaultPurposeFor(kind: MediaKind): StoragePurpose {
  if (kind === 'athlete_photo') return 'profile_photo'
  if (kind === 'consent_evidence') return 'consent_form'
  return 'school_id'
}

export async function uploadPrivateMedia(
  api: SupabaseClient,
  opts: {
    organizationId: string
    athleteId: string
    kind: MediaKind
    purpose?: StoragePurpose
    file: File
    skipSignedUrl?: boolean
  }
): Promise<{ data?: MediaUploadResult; error?: string }> {
  if (!opts.athleteId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(opts.athleteId)) {
    return { error: 'Athlete record must be saved before uploading private media.' }
  }
  const validationError = validateMediaFile(opts.file, opts.kind)
  if (validationError) return { error: validationError }

  const safeName = opts.file.name.replace(/[^a-zA-Z0-9._-]/g, '_')
  const purpose = opts.purpose ?? defaultPurposeFor(opts.kind)
  let bucket = defaultBucketFor(opts.kind)
  let objectPath = `${opts.organizationId}/${opts.athleteId}/${purpose}/${Date.now()}-${safeName}`
  let fileRef = `${bucket}/${objectPath}`
  let storageObjectId: string | null = null

  const prep = await api.rpc('storage_media_command', {
    payload: {
      operation: 'prepare_upload',
      organization_id: opts.organizationId,
      athlete_id: opts.athleteId,
      purpose,
      file_name: safeName,
      mime_type: opts.file.type || 'application/octet-stream',
      size_bytes: opts.file.size,
      request_id: crypto.randomUUID(),
    }
  })

  if (prep.error) {
    return { error: humanizeError(prep.error, false, 'Upload authorization denied.') }
  }
  if (prep.data && typeof prep.data === 'object') {
    const pd = prep.data as Record<string, unknown>
    if (typeof pd.storage_object_id === 'string' && pd.storage_object_id) storageObjectId = pd.storage_object_id
    if (typeof pd.bucket === 'string' && pd.bucket) bucket = pd.bucket
    if (typeof pd.object_path === 'string' && pd.object_path) objectPath = pd.object_path
    if (typeof pd.file_ref === 'string' && pd.file_ref) fileRef = pd.file_ref
  }

  const uploadRes = await api.storage.from(bucket).upload(objectPath, opts.file, {
    upsert: false,
    contentType: opts.file.type || undefined,
  })
  if (uploadRes.error) {
    return { error: humanizeError(uploadRes.error, false, 'Could not upload file to private storage.') }
  }

  const confirmRes = await api.rpc('storage_media_command', {
    payload: {
      operation: 'confirm_upload',
      organization_id: opts.organizationId,
      storage_object_id: storageObjectId,
      bucket,
      object_path: objectPath,
      request_id: crypto.randomUUID(),
    }
  })
  if (confirmRes.error) {
    return { error: humanizeError(confirmRes.error, false, 'Could not confirm private media upload.') }
  }
  if (confirmRes.data && typeof confirmRes.data === 'object') {
    const cd = confirmRes.data as Record<string, unknown>
    if (typeof cd.file_ref === 'string' && cd.file_ref) fileRef = cd.file_ref
  }

  const signedUrl = opts.skipSignedUrl
    ? null
    : await fetchSignedMediaUrl(api, {
        organizationId: opts.organizationId,
        athleteId: opts.athleteId,
        bucket,
        objectPath,
      })

  return {
    data: {
      storageObjectId,
      bucket,
      objectPath,
      fileRef,
      fileName: safeName,
      signedUrl,
    }
  }
}

export async function fetchSignedMediaUrl(
  api: SupabaseClient,
  opts: {
    organizationId: string
    athleteId?: string
    bucket: string
    objectPath: string
    expiresInSeconds?: number
  }
): Promise<string | null> {
  const cleanPath = opts.objectPath.startsWith(`${opts.bucket}/`)
    ? opts.objectPath.slice(opts.bucket.length + 1)
    : opts.objectPath
  const signed = await api.storage.from(opts.bucket).createSignedUrl(
    cleanPath,
    opts.expiresInSeconds ?? 300
  )
  if (signed.error || !signed.data?.signedUrl) return null
  return signed.data.signedUrl
}
