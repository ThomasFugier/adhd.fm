import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getArticle, readContent, readStudioContent, removeTrack, writeArticle, writeSchedule } from './database';
import { demoContent } from './content';

beforeAll(() => vi.stubEnv('RADIO_DB_PATH', ':memory:'));
afterAll(() => vi.unstubAllEnvs());

describe('SQLite studio', () => {
  it('initialises the demo schedule references', () => {
    const { slots, tracks, shows } = readContent();
    expect(slots).toEqual(demoContent.slots);
    for (const slot of slots) {
      expect(tracks.some(track => track.id === slot.trackId)).toBe(true);
      expect(shows.some(show => show.id === slot.showId)).toBe(true);
    }
  });

  it('filters drafts and scheduled articles from the public site', () => {
    const entry = { ...demoContent.articles[0], slug: 'test-publication', status: 'draft' as const };
    writeArticle(entry);
    expect(readStudioContent().articles.some(article => article.slug === entry.slug)).toBe(true);
    expect(readContent().articles.some(article => article.slug === entry.slug)).toBe(false);

    writeArticle({ ...entry, status: 'published', publishAt: '2999-01-01T00:00:00.000Z' }, getArticle(entry.slug));
    expect(readContent().articles.some(article => article.slug === entry.slug)).toBe(false);
    writeArticle({ ...entry, status: 'published', publishAt: '2020-01-01T00:00:00.000Z' }, getArticle(entry.slug));
    expect(readContent().articles.some(article => article.slug === entry.slug)).toBe(true);
  });

  it('rejects unknown tracks and stale schedule revisions', () => {
    const { anchor, slots } = readStudioContent();
    const previous = { anchor, slots };
    expect(() => writeSchedule([{ ...slots[0], trackId: 'absent' }], anchor, previous)).toThrow();
    expect(readContent().slots).toEqual(slots);

    writeSchedule([...slots].reverse(), anchor, previous);
    expect(() => writeSchedule(slots, anchor, previous)).toThrow('The schedule has changed');
    const current = readContent();
    writeSchedule(slots, anchor, { anchor: current.anchor, slots: current.slots });
  });

  it('protects tracks referenced by magazine articles', () => {
    const trackId = demoContent.tracks[0].id;
    expect(() => removeTrack(trackId)).toThrow('This track is used in an article.');
    expect(readContent().tracks.some(track => track.id === trackId)).toBe(true);
  });
});
