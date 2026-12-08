/**
 * Showcase rules, PURE so the routes, the settings form and the tests share them.
 *
 * A showcase item is a video, a photo, a PDF or a link. Uploads are re-checked by
 * their first bytes here; the declared content type is never trusted.
 */

export const MAX_ITEMS = 6;
export const MAX_IMAGE_BYTES = 4_000_000;
// Vercel functions refuse request bodies over 4.5 MB before our handler runs.
export const MAX_PDF_BYTES = 4_000_000;
/** The biggest body the upload route will read at all. */
export const MAX_UPLOAD_BYTES = MAX_PDF_BYTES;

export type ShowcaseKind = 'video' | 'photo' | 'document' | 'link';

export type DetectedFile =
  | {
      kind: 'photo';
      contentType: 'image/jpeg' | 'image/png' | 'image/webp';
      ext: 'jpg' | 'png' | 'webp';
    }
  | { kind: 'document'; contentType: 'application/pdf'; ext: 'pdf' };

/** What the bytes say they are, whatever the upload claimed. Null: not allowed. */
export function detectFile(bytes: Uint8Array): DetectedFile | null {
  if (bytes.length > 12) {
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
      return { kind: 'photo', contentType: 'image/jpeg', ext: 'jpg' };
    }
    const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    if (png.every((b, i) => bytes[i] === b)) {
      return { kind: 'photo', contentType: 'image/png', ext: 'png' };
    }
    const ascii = (from: number, text: string) =>
      [...text].every((c, i) => bytes[from + i] === c.charCodeAt(0));
    if (ascii(0, 'RIFF') && ascii(8, 'WEBP')) {
      return { kind: 'photo', contentType: 'image/webp', ext: 'webp' };
    }
  }
  if (
    bytes.length > 8 &&
    bytes[0] === 0x25 && // %
    bytes[1] === 0x50 && // P
    bytes[2] === 0x44 && // D
    bytes[3] === 0x46 && // F
    bytes[4] === 0x2d // -
  ) {
    return { kind: 'document', contentType: 'application/pdf', ext: 'pdf' };
  }
  return null;
}

export type FileCheck =
  | { ok: true; file: DetectedFile }
  | { ok: false; error: 'empty' | 'too_large' | 'unsupported_file' };

export function checkShowcaseFile(bytes: Uint8Array): FileCheck {
  if (bytes.length === 0) return { ok: false, error: 'empty' };
  const file = detectFile(bytes);
  if (!file) return { ok: false, error: 'unsupported_file' };
  const max = file.kind === 'photo' ? MAX_IMAGE_BYTES : MAX_PDF_BYTES;
  if (bytes.length > max) return { ok: false, error: 'too_large' };
  if (
    file.kind === 'document' &&
    /\/(?:JavaScript|JS|OpenAction|Launch)\b/.test(new TextDecoder('latin1').decode(bytes))
  ) {
    return { ok: false, error: 'unsupported_file' };
  }
  return { ok: true, file };
}

/**
 * A URL a rep may link to: http or https only, no credentials in it, a real host,
 * at most 2048 characters. Returns the normalised URL or null. Video links must be
 * https (a prospect on a phone should not be sent to a plain-http page).
 */
export function parseShowcaseUrl(value: unknown, kind: 'video' | 'link' = 'link'): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (text.length === 0 || text.length > 2048) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && !(kind === 'link' && url.protocol === 'http:')) return null;
  if (url.username || url.password) return null;
  if (!url.hostname.includes('.')) return null;
  // Checked again after encoding: non-ASCII expands and the column allows 2048.
  const out = url.toString();
  return out.length > 2048 ? null : out;
}

/** The storage path inside the bucket for a file we stored, else null. */
export function ownShowcasePath(
  url: string | null,
  bucketUrlPrefix: string,
  userId: string,
): string | null {
  if (!url || !url.startsWith(bucketUrlPrefix)) return null;
  const path = (url.slice(bucketUrlPrefix.length).split('?')[0] ?? '').replace(/^\/+/, '');
  if (!path.startsWith(`${userId}/`) || path.includes('..')) return null;
  return path;
}

/** Title for an upload, taken from the optional query string (photos may have none). */
export function cleanTitle(value: string | null, max = 120): string | null {
  const text = (value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
  return text || null;
}

export function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}
