import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { radioOwnerCookie, verifyRadioOwner } from '../../lib/radio-owner';
import { clearLoginAttempts, findStudioUser, registerLoginAttempt, type StudioRole, type StudioUser } from '../../lib/database';

const cookieName = 'radio-studio-session';
const sessionSeconds = 8 * 60 * 60;

export function studioConfig() {
  const username = process.env.STUDIO_ADMIN_USER?.trim().toLowerCase();
  const password = process.env.STUDIO_ADMIN_PASSWORD;
  const secret = process.env.STUDIO_SESSION_SECRET;
  if (!username || !/^[a-z0-9._@+-]{1,100}$/.test(username) || !password || password.length < 12 ||
      !secret || secret.length < 32) return undefined;
  return { username, password, secret };
}

function equal(left: string, right: string) {
  const a = createHash('sha256').update(left).digest();
  const b = createHash('sha256').update(right).digest();
  return timingSafeEqual(a, b);
}

export function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  return salt + '.' + scryptSync(password, salt, 64).toString('hex');
}

function signature(payload: string, key: string, credential: string) {
  return createHmac('sha256', key).update(payload).update('\n').update(credential).digest('base64url');
}

export async function mayAccessStudio() {
  if (process.env.VERCEL !== '1' && !process.env.SPOTIFY_RADIO_ADMIN_ACCOUNT_ID?.trim()) return true;
  return verifyRadioOwner((await cookies()).get(radioOwnerCookie)?.value);
}

export async function signIn(username: string, password: string) {
  if (!await mayAccessStudio()) return false;
  const config = studioConfig();
  if (!config || !/^[a-z0-9._@+-]{1,100}$/.test(username) || password.length > 200 ||
      !registerLoginAttempt(username)) return false;
  const stored = username === config.username ? undefined : findStudioUser(username);
  const credential = username === config.username ? config.password : stored?.passwordHash;
  const [salt, expected] = stored?.passwordHash.split('.') ?? ['radio-studio-dummy-salt', ''];
  const matched = equal(scryptSync(password, salt, 64).toString('hex'), expected);
  const allowed = username === config.username ? equal(config.password, password) : matched;
  if (!allowed || !credential) return false;

  clearLoginAttempts(username);
  const expires = Date.now() + sessionSeconds * 1000;
  const payload = Buffer.from(JSON.stringify({ username, expires })).toString('base64url');
  const cookieJar = await cookies();
  cookieJar.set(cookieName, payload + '.' + signature(payload, config.secret, credential), {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/studio',
    maxAge: sessionSeconds,
  });
  return true;
}

export async function signOut() {
  const cookieJar = await cookies();
  cookieJar.set(cookieName, '', { path: '/studio', maxAge: 0 });
}

export async function getStudioUser(): Promise<StudioUser | undefined> {
  if (!await mayAccessStudio()) return undefined;
  const config = studioConfig();
  const session = (await cookies()).get(cookieName)?.value;
  if (!config || !session) return undefined;
  try {
    const [payload, digest, extra] = session.split('.');
    if (!payload || !digest || extra !== undefined) return undefined;
    const { username, expires } = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (typeof username !== 'string' || typeof expires !== 'number' || expires <= Date.now()) return undefined;
    const isAdmin = username === config.username;
    const stored = isAdmin ? undefined : findStudioUser(username);
    const credential = isAdmin ? config.password : stored?.passwordHash;
    if (!credential || !equal(digest, signature(payload, config.secret, credential))) return undefined;
    return isAdmin ? { username, role: 'admin' } : { username, role: stored!.role };
  } catch {
    return undefined;
  }
}

export async function requireStudioRole(roles: StudioRole[]) {
  const user = await getStudioUser();
  if (!user || !roles.includes(user.role)) redirect('/studio');
  return user;
}
