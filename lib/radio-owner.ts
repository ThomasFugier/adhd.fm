import { createHmac, timingSafeEqual } from 'node:crypto'

export const radioOwnerCookie = 'ho_radio_owner'

export function isRadioOwner(accountId: string | null | undefined) {
  const ownerId = process.env.SPOTIFY_RADIO_ADMIN_ACCOUNT_ID?.trim()
  return Boolean(ownerId && accountId === ownerId)
}

export function signRadioOwner(expires: number, ownerId: string, secret: string) {
  const signature = createHmac('sha256', secret).update(`ADHD.FM Radio Studio\n${ownerId}\n${expires}`).digest('base64url')
  return `${expires}.${signature}`
}

export function verifyRadioOwner(value: string | undefined) {
  const ownerId = process.env.SPOTIFY_RADIO_ADMIN_ACCOUNT_ID?.trim()
  const secret = process.env.SPOTIFY_SESSION_SECRET
  if (!ownerId || !secret || secret.length < 32 || !value || !/^\d{13}\.[\w-]{43}$/.test(value)) return false
  const expires = Number(value.slice(0, 13))
  if (expires <= Date.now()) return false
  const expected = signRadioOwner(expires, ownerId, secret)
  return timingSafeEqual(Buffer.from(value), Buffer.from(expected))
}
