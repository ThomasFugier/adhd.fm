import { createHash } from 'node:crypto';
import type { Block } from '../../lib/content';
import { blockTypes } from './fields';

export function versionOf(value: unknown) {
  return createHash('sha256').update(JSON.stringify(value ?? null)).digest('base64url');
}

export function field(form: FormData, name: string, options: { max?: number; required?: boolean; raw?: boolean } = {}) {
  const value = form.get(name);
  const result = typeof value === 'string' ? (options.raw ? value : value.trim()) : '';
  if (result.length > (options.max ?? 200) || (options.required && !result)) {
    throw new Error('Required field or invalid length: ' + name);
  }
  return result;
}

export function identifier(value: string) {
  if (!/^[a-z0-9][a-z0-9-]{0,89}$/.test(value)) throw new Error('Invalid identifier.');
  return value;
}

export function mediaURL(value: string, local = false) {
  if (!value) return '';
  if (local && /^\/(?!\/)[^\\\u0000-\u0020]+$/.test(value)) return value;
  const url = URL.parse(value);
  if (!url || url.protocol !== 'https:' || url.username || url.password) throw new Error('An HTTPS URL is required.');
  return url.href;
}

export function parseBlocks(raw: string): Block[] {
  const values: unknown = JSON.parse(raw);
  if (!Array.isArray(values) || values.length > 100) throw new Error('Invalid block list.');
  return values.map((input: unknown) => {
    if (!input || typeof input !== 'object') throw new Error('Invalid block.');
    const value = input as Record<string, unknown>;
    if (typeof value.type !== 'string' || !Object.hasOwn(blockTypes, value.type)) throw new Error('Unknown block type.');
    const type = value.type as Block['type'];
    const block: Block = { type };
    for (const key of ['title', 'text'] as const) {
      if (value[key] === undefined || value[key] === '') continue;
      if (typeof value[key] !== 'string' || value[key].length > (key === 'title' ? 200 : 20_000)) {
        throw new Error('Invalid block text.');
      }
      block[key] = value[key].trim();
    }
    if (value.url) {
      if (typeof value.url !== 'string' || value.url.length > 2000) throw new Error('Invalid block URL.');
      block.url = mediaURL(value.url, type === 'image');
      if (type === 'embed' && !/^https:\/\/open\.spotify\.com\/(?:embed\/)?(?:track|album|playlist)\/[a-zA-Z0-9]+(?:\?[^#]*)?$/.test(block.url)) {
        throw new Error('An official Spotify URL is required.');
      }
    }
    if (value.images !== undefined) {
      if (!Array.isArray(value.images) || value.images.length > 30 ||
          value.images.some(item => typeof item !== 'string' || item.length > 2000)) {
        throw new Error('Invalid gallery.');
      }
      block.images = value.images.filter(Boolean).map(item => mediaURL(item, true));
    }
    if (value.trackIds !== undefined) {
      if (!Array.isArray(value.trackIds) || value.trackIds.length > 100 ||
          value.trackIds.some(item => typeof item !== 'string')) throw new Error('Invalid track selection.');
      block.trackIds = value.trackIds.map(identifier);
    }
    if (value.seconds !== undefined) {
      if (typeof value.seconds !== 'number' || !Number.isInteger(value.seconds) || value.seconds < 0 || value.seconds > 86400) {
        throw new Error('Invalid timestamp.');
      }
      block.seconds = value.seconds;
    }
    return block;
  });
}
