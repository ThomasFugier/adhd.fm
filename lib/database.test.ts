import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getArticle, readContent, readStudioContent, removeTrack, withStudioDatabase, writeArticle, writeSchedule } from './database';
import { demoContent } from './content';

const blob = vi.hoisted(() => ({
  enabled: false,
  content: null as { body: Uint8Array; revision: string } | null,
  writes: 0,
  failWrite: false,
  Conflict: class BlobWriteConflict extends Error {},
}));

vi.mock('./server-blob', () => ({
  blobStorageEnabled: () => blob.enabled,
  readPrivateBlob: async () => blob.content,
  writePrivateBlob: async (_path: string, body: Uint8Array, revision?: string) => {
    if (blob.failWrite) throw new Error('Storage unavailable');
    if (revision !== blob.content?.revision) throw new blob.Conflict();
    blob.content = { body, revision: String(++blob.writes) };
    return blob.content.revision;
  },
  BlobWriteConflict: blob.Conflict,
}));

beforeAll(() => vi.stubEnv('RADIO_DB_PATH', ':memory:'));
afterAll(() => vi.unstubAllEnvs());

describe('Studio snapshots', () => {
  it('keeps edits across independent requests and rejects stale or failed uploads', async () => {
    blob.enabled = true;
    try {
      const draft = { ...demoContent.articles[0], slug: 'persistent-draft', status: 'draft' as const };
      expect((await withStudioDatabase(readContent)).articles.length).toBeGreaterThan(0);
      expect(blob.writes).toBe(0);
      await withStudioDatabase(() => writeArticle(draft), true);
      expect((await withStudioDatabase(readStudioContent)).articles).toContainEqual(draft);
      expect((await withStudioDatabase(readContent)).articles.map(article => article.slug)).not.toContain(draft.slug);

      let resume: () => void = () => {};
      const ready = new Promise<void>(resolve => { resume = resolve; });
      let arrivals = 0;
      const save = (slug: string) => withStudioDatabase(async () => {
        writeArticle({ ...draft, slug });
        if (++arrivals === 2) resume();
        await ready;
      }, true);
      const competing = await Promise.allSettled([save('first-save'), save('second-save')]);
      expect(competing.filter(result => result.status === 'fulfilled')).toHaveLength(1);
      expect(competing).toContainEqual(expect.objectContaining({
        status: 'rejected', reason: expect.objectContaining({ message: expect.stringContaining('Studio changed') }),
      }));

      blob.failWrite = true;
      await expect(withStudioDatabase(() => writeArticle({ ...draft, slug: 'not-saved' }), true))
        .rejects.toThrow('Could not save your changes');
      const final = await withStudioDatabase(readStudioContent);
      const slugs = final.articles.map(article => article.slug);
      expect(slugs).toContain(draft.slug);
      expect(slugs).not.toContain('not-saved');
      expect(slugs.filter(slug => slug === 'first-save' || slug === 'second-save')).toHaveLength(1);
      expect(blob.writes).toBe(2);
    } finally {
      blob.enabled = false;
      blob.content = null;
      blob.failWrite = false;
      blob.writes = 0;
    }
  });
});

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
