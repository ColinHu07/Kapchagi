import type { SkipReason } from './import-report';
import { EncryptJWT, jwtDecrypt, base64url } from 'jose';

export const GOOGLE_SCOPE = 'https://www.googleapis.com/auth/photospicker.mediaitems.readonly';
export const GOOGLE_CALLBACK = '/api/google-photos/callback';
export function validGoogleFlow(value: unknown): value is string { return typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value); }
export type GoogleTokens = { access_token: string; refresh_token?: string; expiresAt: number; scope: string };
export type PickedItem = { id: string; createTime: string; type: 'PHOTO' | 'VIDEO'; mediaFile: { baseUrl: string; filename?: string; mimeType?: string; mediaFileMetadata?: { width?: number; height?: number; cameraMake?: string; cameraModel?: string; videoMetadata?: { processingStatus?: string } } } };

export class GooglePhotoError extends Error {
  status: number;
  code: string;
  constructor(code: string, message: string, status = 400) { super(message); this.code = code; this.status = status; }
}
export function requireSameOrigin(request: Request, expectedOrigin: string) {
  if (request.headers.get('origin') !== expectedOrigin) throw new GooglePhotoError('invalid_origin', 'Please try again from Kapchagi.', 403);
}
export function validateMediaUrl(value: string) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || !url.hostname.endsWith('.googleusercontent.com') || url.port || url.username || url.password) throw new GooglePhotoError('invalid_media', 'Google returned an unsupported photo address.', 502);
  return url.href;
}
export function validatePickerUrl(value: string) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.hostname !== 'photos.google.com' || url.port || url.username || url.password) throw new GooglePhotoError('invalid_picker', 'Google returned an unsupported picker address.', 502);
  // Keep Google's confirmation visible. Auto-closing can reveal an older
  // picker in Safari instead of returning to the tab running the import.
  return url.href;
}
export function googleItemEligible(item: PickedItem) { return !googleItemSkipReason(item); }
export function googleItemSkipReason(item: PickedItem): SkipReason | undefined {
  const file = item.mediaFile;
  const date = Date.parse(item.createTime);
  if (!Number.isFinite(date) || date < Date.UTC(2026, 0, 1) || date >= Date.UTC(2027, 0, 1)) return 'date';
  if (!file) return 'unsupported';
  if (/screen[ _-]?(?:shot|record)/i.test(file.filename || '')) return 'screenshot';
  const metadata = file.mediaFileMetadata;
  if (item.type === 'VIDEO') return !metadata?.videoMetadata?.processingStatus || metadata.videoMetadata.processingStatus === 'READY' ? undefined : 'unsupported';
  if (item.type !== 'PHOTO') return 'unsupported';
  // Edited and shared camera photos may have no camera tags. Inspect their pixels instead.
}
export async function seal(payload: Record<string, unknown>, key: string, subject: string, purpose: string, seconds?: number) {
  const jwt = new EncryptJWT(payload).setProtectedHeader({ alg: 'dir', enc: 'A256GCM' }).setSubject(subject).setAudience(`kapchagi:${purpose}`).setIssuedAt();
  if (seconds) jwt.setExpirationTime(`${seconds}s`);
  return jwt.encrypt(base64url.decode(key));
}
export async function unseal<T>(value: string, key: string, subject: string, purpose: string): Promise<T> {
  const result = await jwtDecrypt(value, base64url.decode(key), { audience: `kapchagi:${purpose}`, keyManagementAlgorithms: ['dir'], contentEncryptionAlgorithms: ['A256GCM'] });
  if (result.payload.sub !== subject) throw new GooglePhotoError('invalid_session', 'Please connect Google Photos again.', 403);
  return result.payload as T;
}
export function randomSecret() { return base64url.encode(crypto.getRandomValues(new Uint8Array(32))); }
export async function challenge(verifier: string) { return base64url.encode(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)))); }
export function oauthCookie(value: string, secure: boolean, maxAge = 600) { return `kapchagi_google_oauth=${value}; Path=/api/google-photos; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? '; Secure' : ''}`; }
