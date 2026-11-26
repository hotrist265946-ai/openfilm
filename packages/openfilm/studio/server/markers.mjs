// @ts-check
/**
 * A project's markers (`.film/markers.json`): named, colored places on the film or on a clip, set in Studio's
 * timeline (M). Studio's own, beside film.html, not in it (SPEC §1: an editor's own state lives in `.film/`): a marker
 * changes nothing in the film. A marker is `{ id, t, clip?, name?, color }`: `t` in film seconds, or with `clip` (a
 * clip's id) in seconds of that clip's file (see the editor's lib/markers.ts).
 *
 *   GET markers               → { markers }
 *   PUT markers { markers }   → { markers }: the whole list, as kept
 */
import { mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { writeAtomic } from './atomic.mjs';
import { HttpError, json, readJson } from './http.mjs';
import { TOOL_DIR } from './projects.mjs';

export const MARKERS_FILE = `${TOOL_DIR}/markers.json`;
/** The notes (批注) as words to read, beside film.html, written with the markers: for the person and their agent. */
export const NOTES_FILE = '批注.md';
const COLORS = ['blue', 'green', 'yellow', 'orange', 'red', 'purple'];
const MAX = 1000;
const NAME_MAX = 80;
const NOTE_MAX = 4000;
const ABOUT_MAX = 400;
const AIMS = ['画面', '字幕', '配音', '整体'];

/**
 * A note (批注) is a marker with `note` (what the person wants changed), `about` (what it is on) and, on the film, `end`
 * (it then covers [t, end]).
 * @typedef {{ id: string, t: number, clip?: string, name?: string, color: string, end?: number, note?: string, about?: string, aim?: string[] }} Marker
 */

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The markers as kept: what is not one is left out. @param {unknown} raw @returns {Marker[]} */
export function parseMarkers(raw) {
  if (!Array.isArray(raw)) return [];
  /** @type {Marker[]} */
  const out = [];
  const ids = new Set();
  for (const m of raw) {
    if (!isRecord(m) || typeof m.id !== 'string' || !m.id || m.id.length > 64 || ids.has(m.id)) continue;
    if (typeof m.t !== 'number' || !Number.isFinite(m.t) || m.t < 0) continue;
    ids.add(m.id);
    const name = typeof m.name === 'string' ? m.name.trim().slice(0, NAME_MAX) : '';
    const t = Math.round(m.t * 1000) / 1000;
    const clip = typeof m.clip === 'string' && m.clip ? m.clip.slice(0, 200) : '';
    const end = !clip && typeof m.end === 'number' && Number.isFinite(m.end) && m.end > t ? Math.round(m.end * 1000) / 1000 : null;
    out.push({
      id: m.id,
      t,
      ...(clip ? { clip } : {}),
      ...(name ? { name } : {}),
      color: COLORS.includes(String(m.color)) ? String(m.color) : 'blue',
      ...(end != null ? { end } : {}),
      ...(typeof m.note === 'string' ? { note: m.note.slice(0, NOTE_MAX) } : {}),
      ...(typeof m.about === 'string' ? { about: m.about.slice(0, ABOUT_MAX) } : {}),
      ...(Array.isArray(m.aim) ? { aim: AIMS.filter((a) => /** @type {unknown[]} */ (m.aim).includes(a)) } : {}),
    });
    if (out.length >= MAX) break;
  }
  return out;
}

/** @param {string} root @returns {Promise<Marker[]>} */
export async function readMarkers(root) {
  try {
    return parseMarkers(JSON.parse(await readFile(join(root, MARKERS_FILE), 'utf8')));
  } catch { return []; }
}

/** @param {string} root @param {unknown} list @returns {Promise<Marker[]>} */
export async function writeMarkers(root, list) {
  if (!Array.isArray(list)) throw new HttpError(400, 'markers: a list of { id, t, clip?, name?, color }');
  const kept = parseMarkers(list);
  await mkdir(dirname(join(root, MARKERS_FILE)), { recursive: true });
  await writeAtomic(join(root, MARKERS_FILE), `${JSON.stringify(kept, null, 2)}\n`);
  await writeNotes(root, kept);
  return kept;
}

/** Seconds as m:ss.ss. @param {number} t */
const clock = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`;

/**
 * `批注.md`: every note in film order (where, what it is on, what to change). Written while there are notes, or once
 * there were (then it says there are none): never when a project has only markers.
 * @param {string} root @param {Marker[]} list
 */
export async function writeNotes(root, list) {
  const notes = list.filter((m) => m.note !== undefined || m.end !== undefined || m.about !== undefined || m.aim !== undefined).sort((a, b) => a.t - b.t);
  const path = join(root, NOTES_FILE);
  if (!notes.length) {
    try { await readFile(path); } catch { return; }
  }
  const lines = ['# 批注', '', '在 OpenFilm Studio 里写的修改意见（自动生成，请在 Studio 里改，不要直接改这个文件）。时间是成片时间。', ''];
  if (!notes.length) lines.push('（暂无批注）', '');
  notes.forEach((m, i) => {
    const where = m.end !== undefined ? `${clock(m.t)} – ${clock(m.end)}` : clock(m.t);
    const aim = m.aim?.length ? `【改${m.aim.join('、')}】` : '';
    lines.push(`## ${i + 1}. ${where}　${aim}`.trimEnd(), '');
    if (m.about) lines.push(`> 新建时选中：${m.about}（之后拖动过的话，以上面的时间为准）`, '');
    lines.push((m.note ?? '').trim() || '（还没写意见）', `<!-- id: ${m.id} -->`, '');
  });
  await writeAtomic(path, lines.join('\n'));
}

/**
 * `markers` of a project. True when it was this route.
 * @param {import('./http.mjs').Req} req @param {import('./http.mjs').Res} res @param {string} root @param {string} rest
 */
export async function markersRoute(req, res, root, rest) {
  if (rest !== 'markers') return false;
  if (req.method === 'GET') { json(res, 200, { markers: await readMarkers(root) }); return true; }
  if (req.method === 'PUT') {
    const body = await readJson(req);
    if (!isRecord(body)) throw new HttpError(400, 'which markers? { markers }');
    json(res, 200, { markers: await writeMarkers(root, body.markers) });
    return true;
  }
  return false;
}
