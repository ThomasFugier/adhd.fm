'use server';

import { randomUUID } from 'node:crypto';
import { revalidatePath, revalidateTag } from 'next/cache';
import { redirect } from 'next/navigation';
import {
  getArticle, readStudioContent, removeArticle, removeShow, removeStudioUser, removeTrack,
  withStudioDatabase, writeArticle, writeSchedule, writeShow, writeStudioUser, writeTrack,
  type StudioRole, type StudioUser,
} from '../../lib/database';
import type { Article, Slot } from '../../lib/content';
import { publicContentTag } from '../../lib/public-content';
import { publishRadioDay, readRadioQueue } from '../../lib/radio-queue-files';
import { getStudioUser, hashPassword, mayAccessStudio, signIn, signOut, studioConfig } from './session';
import { field, identifier, mediaURL, parseBlocks, versionOf } from './validate';

const editorial: StudioRole[] = ['admin', 'editor', 'journalist'];
const radio: StudioRole[] = ['admin', 'scheduler'];

async function finish(target: string, roles: StudioRole[], operation: (user: StudioUser) => void | string, refreshPublic = true): Promise<never> {
  if (!await mayAccessStudio()) redirect('/studio');
  let message = '';
  let saved: string | null = target;
  try {
    saved = await withStudioDatabase(async () => {
      const user = await getStudioUser();
      if (!user || !roles.includes(user.role)) return null;
      return operation(user) ?? target;
    }, true);
  } catch (error) {
    message = error instanceof Error ? error.message : 'Unable to save.';
    if (message.includes('FOREIGN KEY')) message = 'This item is used in the schedule.';
    else if (!/[.!?]$/.test(message) && (message.includes('SQLITE') || message.includes('constraint'))) {
      message = 'Unable to save.';
    }
  }
  if (saved === null) redirect('/studio');
  target = saved;
  if (!message && refreshPublic) {
    revalidateTag(publicContentTag, { expire: 0 });
    revalidatePath('/', 'layout');
  }
  const query = message ? 'error=' + encodeURIComponent(message.slice(0, 250)) : 'saved=1';
  redirect(target + (target.includes('?') ? '&' : '?') + query);
}

export async function login(form: FormData) {
  const username = String(form.get('username') ?? '').trim().toLowerCase();
  const password = String(form.get('password') ?? '');
  const signedIn = await signIn(username, password).catch(() => null);
  if (signedIn === null) redirect('/studio?error=Studio%20is%20temporarily%20unavailable.');
  if (!signedIn) redirect('/studio?error=Sign-in%20failed.');
  redirect('/studio');
}

export async function logout() {
  await signOut();
  redirect('/studio');
}

export async function saveTrack(form: FormData) {
  await finish('/studio?tab=library', radio, () => {
    const existing = field(form, 'id');
    const id = existing ? identifier(existing) : randomUUID();
    const duration = Number(field(form, 'duration', { required: true }));
    if (!Number.isInteger(duration) || duration < 1 || duration > 86400) throw new Error('Invalid duration.');
    const spotifyUri = field(form, 'spotifyUri');
    if (spotifyUri && !/^spotify:track:[a-zA-Z0-9]{22}$/.test(spotifyUri)) throw new Error('Invalid Spotify reference.');
    writeTrack({
      id, duration,
      title: field(form, 'title', { required: true }),
      artist: field(form, 'artist', { required: true }),
      album: field(form, 'album', { required: true }),
      art: mediaURL(field(form, 'art', { max: 2000, required: true }), true),
      label: field(form, 'label'),
      genre: field(form, 'genre'),
      spotifyUri: spotifyUri || undefined,
    });
  });
}

export async function deleteTrack(form: FormData) {
  await finish('/studio?tab=library', radio, () => {
    const id = identifier(field(form, 'id'));
    if (readRadioQueue(readStudioContent()).entries.some(entry => entry.track.id === id)) {
      throw new Error('This track is used in a JSON broadcast.');
    }
    removeTrack(id);
  });
}

export async function saveShow(form: FormData) {
  await finish('/studio?tab=radio', radio, () => {
    const existing = field(form, 'id');
    writeShow({
      id: existing ? identifier(existing) : randomUUID(),
      title: field(form, 'title', { required: true }),
      host: field(form, 'host', { required: true }),
      description: field(form, 'description', { max: 2000, required: true }),
    });
  });
}

export async function deleteShow(form: FormData) {
  await finish('/studio?tab=radio', radio, () => {
    const id = identifier(field(form, 'id'));
    if (readRadioQueue(readStudioContent()).entries.some(entry => entry.show.id === id)) {
      throw new Error('This show is used in a JSON broadcast.');
    }
    removeShow(id);
  });
}

export async function saveSchedule(form: FormData) {
  await finish('/studio?tab=radio', radio, () => {
    const values: unknown = JSON.parse(field(form, 'slots', { max: 60_000, required: true }));
    if (!Array.isArray(values) || !values.length || values.length > 200) throw new Error('The schedule must contain 1 to 200 slots.');
    const slots: Slot[] = values.map(value => ({
      trackId: identifier(String(value?.trackId ?? '')),
      showId: identifier(String(value?.showId ?? '')),
    }));
    const { anchor: previousAnchor, slots: previousSlots } = readStudioContent();
    const previous = { anchor: previousAnchor, slots: previousSlots };
    if (field(form, 'version') !== versionOf(previous)) throw new Error('The schedule has changed since you opened it.');
    const rawAnchor = field(form, 'anchor');
    const anchor = rawAnchor ? Date.parse(rawAnchor + 'Z') : previousAnchor;
    if (!Number.isFinite(anchor)) throw new Error('Invalid start date.');
    writeSchedule(slots, anchor, previous);
  });
}

export async function scheduleRadioDay(form: FormData) {
  await finish('/studio?tab=radio', radio, () => {
    const raw = field(form, 'startsAt', { required: true });
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(raw)) throw new Error('Invalid broadcast date.');
    const startsAt = raw + ':00Z';
    const content = readStudioContent();
    const { anchor, slots } = content;
    if (field(form, 'version') !== versionOf({ anchor, slots })) throw new Error('The schedule has changed since you opened it.');
    publishRadioDay(startsAt, slots, content);
  });
}

function mayEdit(article: Article | undefined, user: { username: string; role: StudioRole }) {
  if (user.role === 'journalist' && article && (article.author !== user.username || article.status !== 'draft')) {
    throw new Error('This account can edit only its own drafts.');
  }
}

export async function saveArticle(form: FormData) {
  const currentSlug = String(form.get('currentSlug') ?? '').slice(0, 90);
  const tab = form.get('section') === 'magazine' ? 'magazine' : 'press';
  const target = '/studio?tab=' + tab + '&article=' + encodeURIComponent(currentSlug || 'new');
  await finish(target, editorial, user => {
    const previous = currentSlug ? getArticle(identifier(currentSlug)) : undefined;
    if (field(form, 'version') !== versionOf(previous)) throw new Error('The article has changed since you opened it.');
    mayEdit(previous, user);
    const status = user.role !== 'journalist' && form.get('status') === 'published' ? 'published' : 'draft';
    const publishField = field(form, 'publishAt');
    const publishTime = publishField && status === 'published' ? Date.parse(publishField + 'Z') : undefined;
    if (publishTime !== undefined && !Number.isFinite(publishTime)) throw new Error('Invalid publication date.');
    const date = field(form, 'date', { required: true });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date))) throw new Error('Invalid date.');

    const slug = previous?.slug ?? identifier(field(form, 'slug', { required: true }));
    writeArticle({
      slug,
      section: previous?.section ?? tab,
      title: field(form, 'title', { required: true }),
      category: field(form, 'category', { required: true }),
      author: user.role === 'journalist' ? user.username : field(form, 'author', { required: true }),
      date, status, publishAt: publishTime !== undefined ? new Date(publishTime).toISOString() : undefined,
      description: field(form, 'description', { max: 500, required: true }),
      art: mediaURL(field(form, 'art', { max: 2000, required: true }), true),
      tags: field(form, 'tags', { max: 1000 }).split(',').map(tag => tag.trim()).filter(Boolean),
      blocks: parseBlocks(field(form, 'blocks', { max: 500_000, required: true, raw: true })),
    }, previous);
    return '/studio?tab=' + tab + '&article=' + encodeURIComponent(slug);
  });
}

export async function deleteArticle(form: FormData) {
  const tab = form.get('section') === 'magazine' ? 'magazine' : 'press';
  await finish('/studio?tab=' + tab, editorial, user => {
    const slug = identifier(field(form, 'slug'));
    const previous = getArticle(slug);
    if (!previous || field(form, 'version') !== versionOf(previous)) {
      throw new Error('The article has changed since you opened it.');
    }
    mayEdit(previous, user);
    removeArticle(slug, previous);
  });
}

export async function saveUser(form: FormData) {
  await finish('/studio?tab=users', ['admin'], () => {
    const username = field(form, 'username').toLowerCase();
    const role = field(form, 'role') as StudioRole;
    const password = field(form, 'password', { raw: true });
    if (username === studioConfig()?.username || !/^[a-z0-9._@+-]{1,100}$/.test(username)) throw new Error('Invalid username.');
    if (!['admin', 'editor', 'journalist', 'scheduler'].includes(role)) throw new Error('Invalid role.');
    if (password.length < 12) throw new Error('The password must contain at least 12 characters.');
    writeStudioUser({ username, role }, hashPassword(password));
  }, false);
}

export async function deleteUser(form: FormData) {
  await finish('/studio?tab=users', ['admin'], user => {
    const username = field(form, 'username');
    if (username === user.username || username === studioConfig()?.username) throw new Error('This account cannot be deleted here.');
    removeStudioUser(username);
  }, false);
}
