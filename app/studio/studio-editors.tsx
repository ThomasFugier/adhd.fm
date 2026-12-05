'use client';

import { useId, useRef, useState } from 'react';
import type { Block, Show, Slot, Track } from '../../lib/content';
import { blockTypes } from './fields';

type Ordered<T> = { key: number; value: T };

function useEntries<T>(initial: T[]) {
  const [entries, setEntries] = useState(initial.map((value, key) => ({ value, key })));
  const next = useRef(initial.length);
  return {
    entries,
    append(value: T) {
      const key = next.current++;
      setEntries(items => [...items, { key, value }]);
    },
    replace(key: number, value: T) {
      setEntries(items => items.map(item => item.key === key ? { key, value } : item));
    },
    remove(key: number) {
      setEntries(items => items.filter(item => item.key !== key));
    },
    move(index: number, step: number) {
      setEntries(items => {
        const reordered: Ordered<T>[] = [...items];
        const target = index + step;
        if (target < 0 || target >= items.length) return items;
        [reordered[target], reordered[index]] = [reordered[index], reordered[target]];
        return reordered;
      });
    },
  };
}

function OrderButtons({ index, total, move, remove, allowEmpty = true }: {
  index: number; total: number; move: (step: number) => void; remove: () => void; allowEmpty?: boolean;
}) {
  return <div className="studio-order">
    <button className="studio-mini" type="button" disabled={index === 0} onClick={() => move(-1)} aria-label={`Move row ${index + 1} up`}>↑</button>
    <button className="studio-mini" type="button" disabled={index === total - 1} onClick={() => move(1)} aria-label={`Move row ${index + 1} down`}>↓</button>
    <button className="studio-mini studio-danger" type="button" disabled={!allowEmpty && total <= 1} onClick={remove} aria-label={'Remove row ' + (index + 1)}>×</button>
  </div>;
}

export function ScheduleEditor({ slots, tracks, shows, anchor }: { slots: Slot[]; tracks: Track[]; shows: Show[]; anchor: number }) {
  const rows = useEntries(slots);
  const dateId = useId();
  const initialStart = new Date(anchor).toISOString().slice(0, 16);
  const [start, setStart] = useState(initialStart);
  const previewStart = start === initialStart ? anchor : Date.parse(start + 'Z');
  const durationFor = (id: string) => tracks.find(track => track.id === id)?.duration ?? 0;
  const starts = rows.entries.reduce<number[]>((times, row) => {
    times.push(times[times.length - 1] + durationFor(row.value.trackId));
    return times;
  }, [0]);
  return <>
    <input type="hidden" name="slots" value={JSON.stringify(rows.entries.map(row => row.value))} />
    <input type="hidden" name="anchor" value={start === initialStart ? '' : start} />
    <label className="studio-field" htmlFor={dateId}>
      Loop start (UTC)
      <input id={dateId} type="datetime-local" value={start} required onChange={event => setStart(event.target.value)} />
    </label>
    <div className="studio-timeline">
      {rows.entries.map(({ key, value }, index) => {
        const time = Number.isFinite(previewStart) ? new Date(previewStart + starts[index] * 1000).toISOString().slice(11, 19) : '—';
        return <div className="studio-slot" key={key}>
          <time>{time}</time>
          <label>Track
            <select value={value.trackId} onChange={event => rows.replace(key, { ...value, trackId: event.target.value })}>
              {tracks.map(track => <option value={track.id} key={track.id}>{track.title} · {track.artist}</option>)}
            </select>
          </label>
          <label>Show
            <select value={value.showId} onChange={event => rows.replace(key, { ...value, showId: event.target.value })}>
              {shows.map(show => <option value={show.id} key={show.id}>{show.title}</option>)}
            </select>
          </label>
          <OrderButtons index={index} total={rows.entries.length} move={step => rows.move(index, step)} remove={() => rows.remove(key)} allowEmpty={false} />
        </div>;
      })}
    </div>
    <button className="studio-secondary" type="button" disabled={!tracks.length || !shows.length || rows.entries.length >= 200}
      onClick={() => rows.append({ trackId: tracks[0].id, showId: shows[0].id })}>Add slot</button>
  </>;
}

const textTypes = new Set<Block['type']>(['text', 'quote', 'analysis', 'artist', 'album', 'image', 'timestamp']);
const linkTypes = new Set<Block['type']>(['image', 'video', 'embed', 'link']);
const musicTypes = new Set<Block['type']>(['track', 'album', 'playlist', 'timestamp', 'analysis']);

export function BlocksEditor({ blocks, tracks }: { blocks: Block[]; tracks: Track[] }) {
  const rows = useEntries(blocks);
  return <>
    <input type="hidden" name="blocks" value={JSON.stringify(rows.entries.map(row => row.value))} />
    <div className="studio-blocks">
      {rows.entries.map(({ key, value }, index) => {
        const update = (patch: Partial<Block>) => rows.replace(key, { ...value, ...patch });
        return <fieldset className="studio-block" key={key}>
          <legend>Block {index + 1}</legend>
          <div className="studio-block-top">
            <label>Type
              <select value={value.type} onChange={event => rows.replace(key, { type: event.target.value as Block['type'], title: value.title })}>
                {Object.entries(blockTypes).map(([type, label]) => <option key={type} value={type}>{label}</option>)}
              </select>
            </label>
            <OrderButtons index={index} total={rows.entries.length} move={step => rows.move(index, step)} remove={() => rows.remove(key)} />
          </div>
          {value.type !== 'divider' && value.type !== 'text' && <label>Title
            <input maxLength={200} value={value.title ?? ''} onChange={event => update({ title: event.target.value })} />
          </label>}
          {textTypes.has(value.type) && <label>{value.type === 'image' ? 'Alt text' : 'Text'}
            <textarea maxLength={20000} rows={3} value={value.text ?? ''} onChange={event => update({ text: event.target.value })} />
          </label>}
          {linkTypes.has(value.type) && <label>URL
            <input maxLength={2000} value={value.url ?? ''} onChange={event => update({ url: event.target.value })} />
          </label>}
          {value.type === 'gallery' && <label>One URL per line
            <textarea rows={3} defaultValue={value.images?.join('\n') ?? ''} onChange={event => update({ images: event.target.value.split('\n').map(line => line.trim()) })} />
          </label>}
          {musicTypes.has(value.type) && <div className="studio-tracklist">
            <span>Tracks in playback order</span>
            {(value.trackIds ?? []).map((id, trackIndex) => <div className="studio-inline" key={trackIndex}>
              <select aria-label={'Track ' + (trackIndex + 1)} value={id} onChange={event => update({
                trackIds: value.trackIds?.map((item, position) => position === trackIndex ? event.target.value : item),
              })}>
                {tracks.map(track => <option value={track.id} key={track.id}>{track.title} · {track.artist}</option>)}
              </select>
              <button type="button" className="studio-mini studio-danger" aria-label={'Remove track ' + (trackIndex + 1)}
                onClick={() => update({ trackIds: value.trackIds?.filter((_, position) => position !== trackIndex) })}>×</button>
            </div>)}
            <button type="button" className="studio-secondary" disabled={!tracks.length || (value.trackIds?.length ?? 0) >= 100}
              onClick={() => update({ trackIds: [...(value.trackIds ?? []), tracks[0].id] })}>Add track</button>
          </div>}
          {value.type === 'timestamp' && <label>Timestamp in seconds
            <input type="number" min={0} max={86400} value={value.seconds ?? ''} onChange={event => update({ seconds: event.target.value === '' ? undefined : Number(event.target.value) })} />
          </label>}
        </fieldset>;
      })}
    </div>
    <button className="studio-secondary" type="button" disabled={rows.entries.length >= 100} onClick={() => rows.append({ type: 'text' })}>
      Add block
    </button>
  </>;
}
