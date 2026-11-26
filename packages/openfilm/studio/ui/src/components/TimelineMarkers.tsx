/**
 * Markers on the timeline (lib/markers): pins on their own row under the ruler for the film's, notches on the clips for
 * a clip's. A click goes to a marker and opens its card (its name, its color, delete), a drag moves a pin along its
 * row, a right-click opens the card too. M (or the toolbar's button) adds one at the playhead (M on one opens its card),
 * ⇧M / ⌥M go to the next / the one before.
 */
import * as React from 'react';
import { createPortal } from 'react-dom';
import { Trash2 } from 'lucide-react';

import { useT } from '@/i18n';
import { isNote, MARKER_COLORS, MARKER_NAME_MAX, MARKER_NOTE_MAX, MARKER_PAINT, NOTE_AIMS, NOTE_MIN_MS, type Marker, type MarkerColor, type NoteAim, type PlacedMarker } from '@/lib/markers';
import { formatTimecode } from '@/lib/timecode';

import type { MarkerLaneView } from './Timeline';

export interface MarkerActions {
  onChange: (id: string, change: { name?: string; color?: MarkerColor; t?: number; note?: string; end?: number | null; aim?: readonly NoteAim[] }) => void;
  /** Where the playhead is, ms: a note's start or end is set there from its card. */
  now?: () => number;
  onRemove: (id: string) => void;
  /** The marker whose card is asked for (M again on a marker), and that it was opened. */
  naming: string | null;
  onNamed: () => void;
}

/** The card open for one marker, under (x, y) on the screen; `name`: its name field takes the keys at once. */
type Open = { id: string; x: number; y: number; name: boolean } | null;

/** What a marker is called on the timeline: its name, else a note's first line, else what the note is on. */
function labelOf(m: Marker): string {
  if (m.name) return m.name;
  const first = (m.note ?? '').trim().split('\n')[0] ?? '';
  if (first) return first;
  return isNote(m) ? '批注' : '';
}

/** The card shared by the pins and the notches, and what opens it. */
function useMarkerCard(list: readonly PlacedMarker[], actions: MarkerActions) {
  const [open, setOpen] = React.useState<Open>(null);
  const placed = open ? list.find((p) => p.marker.id === open.id) : undefined;
  /* M on a marker already there: its card, its name field ready (the playhead's knob may cover the pin itself) */
  const { naming, onNamed } = actions;
  React.useEffect(() => {
    if (!naming || !list.some((p) => p.marker.id === naming)) return;
    const el = document.querySelector(`[data-marker="${CSS.escape(naming)}"], [data-clip-marker="${CSS.escape(naming)}"]`);
    const r = el?.getBoundingClientRect();
    if (r) setOpen({ id: naming, x: r.left + r.width / 2, y: r.bottom, name: true });
    onNamed();
  }, [naming, list, onNamed]);
  /* a marker that went (undone, its clip deleted): its card goes with it */
  React.useEffect(() => { if (open && !placed) setOpen(null); }, [open, placed]);
  const card = placed && open ? createPortal(
    <MarkerCard key={placed.marker.id} placed={placed} x={open.x} y={open.y} focusName={open.name} actions={actions} onClose={() => setOpen(null)} />,
    document.body,
  ) : null;
  /** Open a marker's card under its pin. */
  const openAt = (el: Element, p: PlacedMarker, name = false) => {
    const r = el.getBoundingClientRect();
    setOpen({ id: p.marker.id, x: r.left + r.width / 2, y: r.bottom, name });
  };
  return { open, setOpen, openAt, card };
}

/**
 * A marker's card: its name (typed in, kept on Enter or when the card is left), its color (kept at a click), where it
 * is, and delete (also Delete / ⌫ while the card has the keys). Esc or a press elsewhere closes it, the name kept.
 */
function MarkerCard({ placed, x, y, focusName, actions, onClose }: {
  placed: PlacedMarker; x: number; y: number; focusName: boolean; actions: MarkerActions; onClose: () => void;
}) {
  const t = useT();
  const { marker } = placed;
  const box = React.useRef<HTMLDivElement | null>(null);
  const field = React.useRef<HTMLInputElement | null>(null);
  const noteField = React.useRef<HTMLTextAreaElement | null>(null);
  const note = isNote(marker);
  const keepName = () => {
    const name = field.current?.value ?? '';
    const text = noteField.current?.value;
    const change: { name?: string; note?: string } = {};
    if (name.trim() !== (marker.name ?? '')) change.name = name;
    if (text !== undefined && text !== (marker.note ?? '')) change.note = text;
    if (change.name !== undefined || change.note !== undefined) actions.onChange(marker.id, change);
  };
  const close = () => { keepName(); onClose(); };
  const closeRef = React.useRef(close);
  closeRef.current = close;
  React.useEffect(() => {
    if (focusName && noteField.current) { const el = noteField.current; el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
    else if (focusName) { field.current?.focus(); field.current?.select(); } else box.current?.focus();
    /* a press elsewhere: the name as typed is kept, the card goes */
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) closeRef.current(); };
    window.addEventListener('pointerdown', away, true);
    return () => window.removeEventListener('pointerdown', away, true);
  }, [focusName]);
  const W = note ? 320 : 224;
  /* under its pin, or above when it would run off the window's bottom (the timeline is at the bottom) */
  const [top, setTop] = React.useState(y + 6);
  React.useLayoutEffect(() => {
    const h = box.current?.offsetHeight ?? 0;
    setTop(y + 6 + h > window.innerHeight - 8 ? Math.max(8, y - 22 - h) : y + 6);
  }, [y]);
  return (
    <div
      ref={box}
      tabIndex={-1}
      role="dialog"
      aria-label={marker.name || t('editorTools.markerUntitled')}
      data-popover-panel=""
      data-marker-card={marker.id}
      /* portaled, but React still bubbles its events up to the pin's ruler or clip (which take the press for
         themselves, and the field would never get the keys): the card's presses stay in the card */
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        /* the card's keys are its own: not the timeline's (Delete there deletes clips) */
        e.stopPropagation();
        if (e.key === 'Escape') { e.preventDefault(); close(); return; }
        if ((e.key === 'Delete' || e.key === 'Backspace') && e.target === box.current) { e.preventDefault(); actions.onRemove(marker.id); onClose(); }
      }}
      className="fixed z-[10001] flex flex-col gap-2 rounded-[8px] border p-2 shadow-[var(--shadow-lg)] outline-none"
      style={{ left: Math.max(8, Math.min(x - W / 2, window.innerWidth - W - 8)), top, width: W, background: 'var(--bg-raised)', borderColor: 'var(--border)' }}
    >
      <div className="flex items-center gap-1.5">
        <span className="shrink-0"><MarkerGlyph size={13} fill={MARKER_PAINT[marker.color]} /></span>
        <input
          ref={field}
          defaultValue={marker.name ?? ''}
          maxLength={MARKER_NAME_MAX}
          aria-label={t('editorTools.markerName')}
          placeholder={note ? '标题（可不填）' : t('editorTools.markerUntitled')}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter') { e.preventDefault(); close(); }
            if (e.key === 'Escape') { e.preventDefault(); close(); }
          }}
          onBlur={keepName}
          className="h-[24px] min-w-0 flex-1 rounded-[4px] bg-[var(--bg-panel)] px-1.5 text-[12px] text-[var(--text)] outline-none ring-1 ring-[var(--border)] focus:ring-[var(--accent)]"
        />
      </div>
      {note ? (
        <>
          {marker.about ? (
            <div className="line-clamp-3 text-[11px] leading-[1.35]" style={{ color: 'var(--text-muted)' }} title={marker.about} data-note-about="">新建时选中：{marker.about}</div>
          ) : null}
          <textarea
            ref={noteField}
            defaultValue={marker.note ?? ''}
            maxLength={MARKER_NOTE_MAX}
            rows={5}
            aria-label="修改意见"
            placeholder="写下你的修改意见，例如：这里换成更清楚的镜头 / 字幕改成…（⌘Enter 保存并关闭）"
            data-note-text=""
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) { e.preventDefault(); close(); }
            }}
            onBlur={keepName}
            className="min-h-[96px] w-full resize-y rounded-[4px] bg-[var(--bg-panel)] px-1.5 py-1 text-[12px] leading-[1.45] text-[var(--text)] outline-none ring-1 ring-[var(--border)] focus:ring-[var(--accent)]"
          />
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label="要改的是" data-note-aims="">
            <span className="mr-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>要改：</span>
            {NOTE_AIMS.map((a) => {
              const on = marker.aim?.includes(a) ?? false;
              return (
                <button
                  key={a}
                  type="button"
                  aria-pressed={on}
                  data-note-aim={a}
                  onClick={() => actions.onChange(marker.id, { aim: on ? (marker.aim ?? []).filter((x) => x !== a) : [...(marker.aim ?? []), a] })}
                  className="h-[22px] rounded-full px-2 text-[11px] outline-none ring-1 transition focus-visible:ring-[var(--accent)]"
                  style={on
                    ? { background: MARKER_PAINT[marker.color], color: '#111', boxShadow: 'none', borderColor: 'transparent' }
                    : { background: 'var(--bg-panel)', color: 'var(--text-muted)' }}
                >
                  {a}
                </button>
              );
            })}
          </div>
          {actions.now ? (
            <div className="flex items-center gap-1 text-[11px]" style={{ color: 'var(--text-muted)' }} data-note-times="">
              <button
                type="button"
                data-note-set="start"
                title="把批注的起点放到播放头这里"
                onClick={() => {
                  const now = actions.now!();
                  const end = placed.endMs ?? placed.ms;
                  if (now < end - NOTE_MIN_MS / 2) actions.onChange(marker.id, { t: now / 1000, end: end / 1000 });
                }}
                className="rounded-[4px] px-1.5 py-0.5 outline-none ring-1 ring-[var(--border)] transition hover:bg-black/5 focus-visible:ring-[var(--accent)] dark:hover:bg-white/10"
              >起点 = 播放头</button>
              <button
                type="button"
                data-note-set="end"
                title="把批注的终点放到播放头这里"
                onClick={() => {
                  const now = actions.now!();
                  if (now > placed.ms + NOTE_MIN_MS / 2) actions.onChange(marker.id, { end: now / 1000 });
                }}
                className="rounded-[4px] px-1.5 py-0.5 outline-none ring-1 ring-[var(--border)] transition hover:bg-black/5 focus-visible:ring-[var(--accent)] dark:hover:bg-white/10"
              >终点 = 播放头</button>
              <span className="ml-auto" style={{ color: 'var(--text-faint)' }}>或在轨道上拖色带两头</span>
            </div>
          ) : null}
        </>
      ) : null}
      <div className="flex items-center gap-1" role="radiogroup" aria-label={t('editorTools.markerColor')}>
        {MARKER_COLORS.map((c) => (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={marker.color === c}
            aria-label={t(`editorTools.colors.${c}`)}
            title={t(`editorTools.colors.${c}`)}
            onClick={() => actions.onChange(marker.id, { color: c })}
            className="flex h-[22px] w-[22px] items-center justify-center rounded-full outline-none transition hover:bg-black/5 focus-visible:ring-1 focus-visible:ring-[var(--accent)] dark:hover:bg-white/10"
          >
            <span className="block h-3 w-3 rounded-full" style={{ background: MARKER_PAINT[c], boxShadow: marker.color === c ? `0 0 0 2px var(--bg-panel), 0 0 0 3.5px ${MARKER_PAINT[c]}` : undefined }} />
          </button>
        ))}
      </div>
      <div className="flex items-center justify-between border-t pt-1.5" style={{ borderColor: 'var(--border)' }}>
        <span className="font-mono text-[10.5px] tabular-nums" style={{ color: 'var(--text-faint)' }}>{formatTimecode(placed.ms)}{placed.endMs != null ? ` – ${formatTimecode(placed.endMs)}` : ''}</span>
        <button
          type="button"
          onClick={() => { actions.onRemove(marker.id); onClose(); }}
          className="flex items-center gap-1 rounded-[4px] px-1.5 py-0.5 text-[11px] outline-none transition hover:bg-black/5 focus-visible:ring-1 focus-visible:ring-[var(--accent)] dark:hover:bg-white/10"
          style={{ color: 'var(--text-muted)' }}
        >
          <Trash2 size={12} aria-hidden />{note ? '删除批注' : t('editorTools.markerDelete')}
        </button>
      </div>
    </div>
  );
}

/** A marker's name and time, on a tag in its color beside its pin (hovered, or while it is dragged). */
function MarkerTag({ marker, ms, flip }: { marker: Marker; ms: number; flip: boolean }) {
  const t = useT();
  return (
    <span
      className="pointer-events-none absolute top-1/2 z-[3] flex h-[14px] items-center gap-1 whitespace-nowrap rounded-[3px] px-[5px] text-[10px] font-medium leading-none tabular-nums shadow-[0_1px_3px_rgba(0,0,0,.35)]"
      style={{ left: 0, background: MARKER_PAINT[marker.color], color: '#111', transform: `translate(${flip ? 'calc(-100% - 9px)' : '9px'}, -50%)` }}
    >
      <span className="max-w-[220px] truncate">{labelOf(marker) || t('editorTools.markerUntitled')}</span>
      <span style={{ opacity: 0.65 }}>{formatTimecode(ms, { hours: false })}</span>
    </span>
  );
}

/** The marker's shape: a tab pointing down at its moment. Outlined for the toolbar's button, filled for a pin. */
export function MarkerGlyph({ size = 16, fill, ring }: { size?: number; fill?: string; ring?: boolean }) {
  if (!fill) {
    return (
      <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden>
        <path d="M4 2.5h8a1 1 0 0 1 1 1v6.3a1 1 0 0 1-.38.78l-4 3.2a1 1 0 0 1-1.24 0l-4-3.2A1 1 0 0 1 3 9.8V3.5a1 1 0 0 1 1-1Z" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
      </svg>
    );
  }
  return (
    <svg width={size * 0.8} height={size} viewBox="0 0 10 12.5" aria-hidden className="block overflow-visible">
      <path
        d="M1.2.5h7.6a.7.7 0 0 1 .7.7v6.9a.7.7 0 0 1-.26.54L5.44 11.8a.7.7 0 0 1-.88 0L.76 8.64A.7.7 0 0 1 .5 8.1V1.2a.7.7 0 0 1 .7-.7Z"
        fill={fill}
        stroke={ring ? '#fff' : 'rgba(0,0,0,.4)'}
        strokeWidth={ring ? 1.4 : 0.8}
      />
    </svg>
  );
}

/**
 * The film's markers on their row under the ruler: a pin each. Hovered: its name and time, and its line through the
 * timeline. Dragged: it moves (snapping as clips do), its line and time shown all the way. A click goes there and
 * opens its card; a right-click opens the card with its name ready.
 */
export function LaneMarkers({ placed, lane, actions }: { placed: readonly PlacedMarker[]; lane: MarkerLaneView; actions: MarkerActions }) {
  const { open, openAt, card } = useMarkerCard(placed, actions);
  const [moving, setMoving] = React.useState<{ id: string; ms: number } | null>(null);
  const [hover, setHover] = React.useState<string | null>(null);
  const { pxPerMs, widthPx, snapForDrag, guide, preview, seek } = lane;
  /* the click after a drag is not one */
  const wasDragged = React.useRef(false);
  const stopDrag = React.useRef<(() => void) | null>(null);
  React.useEffect(() => () => stopDrag.current?.(), []);
  const press = (e: React.PointerEvent, p: PlacedMarker) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.button !== 0 || stopDrag.current) return;
    wasDragged.current = false;
    const el = e.currentTarget as HTMLElement;
    const pointerId = e.pointerId;
    el.setPointerCapture(pointerId);
    const x0 = e.clientX;
    const color = MARKER_PAINT[p.marker.color];
    const snap = snapForDrag();
    const timeAt = (x: number) => snap(Math.max(0, p.ms + (x - x0) / pxPerMs));
    let to = p.ms;
    let dragged = false;
    let frame = 0;
    let clientX = x0;
    const draw = () => {
      frame = 0;
      const next = timeAt(clientX);
      if (next === to && dragged) return;
      to = next;
      dragged = true;
      setMoving({ id: p.marker.id, ms: to });
      guide({ ms: to, color, held: true });
      preview(to);
    };
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      if (!dragged && Math.abs(ev.clientX - x0) < 4) return;
      clientX = ev.clientX;
      if (!frame) frame = requestAnimationFrame(draw);
    };
    const cleanup = () => {
      if (frame) cancelAnimationFrame(frame);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', finish);
      el.removeEventListener('pointercancel', finish);
      stopDrag.current = null;
    };
    const finish = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      cleanup();
      setMoving(null);
      guide(null);
      if (ev.type === 'pointercancel') {
        if (dragged) seek(p.ms);
        return;
      }
      dragged ||= Math.abs(ev.clientX - x0) >= 4;
      wasDragged.current = dragged;
      if (!dragged) return;
      const at = timeAt(ev.clientX);
      if (at !== p.ms) actions.onChange(p.marker.id, { t: at / 1000 });
      seek(at);
    };
    stopDrag.current = cleanup;
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', finish);
    el.addEventListener('pointercancel', finish);
  };
  /* a note's band in hand: where its start and end are now (ms) */
  const [span, setSpan] = React.useState<{ id: string; a: number; b: number } | null>(null);
  const pressBand = (e: React.PointerEvent, p: PlacedMarker, mode: 'move' | 'start' | 'end') => {
    e.preventDefault();
    e.stopPropagation();
    if (e.button !== 0 || stopDrag.current || p.endMs == null) return;
    const el = e.currentTarget as HTMLElement;
    const band = (el.closest('[data-note-band]') as HTMLElement | null) ?? el;
    const pointerId = e.pointerId;
    el.setPointerCapture(pointerId);
    const x0 = e.clientX;
    const a0 = p.ms;
    const b0 = p.endMs;
    const color = MARKER_PAINT[p.marker.color];
    const snap = snapForDrag();
    const spanAt = (x: number): [number, number] => {
      const d = (x - x0) / pxPerMs;
      if (mode === 'move') { const a = snap(Math.max(0, a0 + d)); return [a, a + (b0 - a0)]; }
      if (mode === 'start') return [Math.min(snap(Math.max(0, a0 + d)), b0 - NOTE_MIN_MS), b0];
      return [a0, Math.max(snap(b0 + d), a0 + NOTE_MIN_MS)];
    };
    let dragged = false;
    let frame = 0;
    let clientX = x0;
    const edgeOf = (n: [number, number]) => (mode === 'end' ? n[1] : n[0]);
    const draw = () => {
      frame = 0;
      const n = spanAt(clientX);
      dragged = true;
      setSpan({ id: p.marker.id, a: n[0], b: n[1] });
      guide({ ms: edgeOf(n), color, held: true });
      preview(edgeOf(n));
    };
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      if (!dragged && Math.abs(ev.clientX - x0) < 4) return;
      clientX = ev.clientX;
      if (!frame) frame = requestAnimationFrame(draw);
    };
    const cleanup = () => {
      if (frame) cancelAnimationFrame(frame);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', finish);
      el.removeEventListener('pointercancel', finish);
      stopDrag.current = null;
    };
    const finish = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      cleanup();
      setSpan(null);
      guide(null);
      if (ev.type === 'pointercancel') { if (dragged) seek(a0); return; }
      dragged ||= Math.abs(ev.clientX - x0) >= 4;
      if (!dragged) { seek(a0); openAt(band, p); return; }
      const [a, b] = spanAt(ev.clientX);
      if (mode === 'move') actions.onChange(p.marker.id, { t: a / 1000 });
      else if (mode === 'start') actions.onChange(p.marker.id, { t: a / 1000, end: b / 1000 });
      else actions.onChange(p.marker.id, { end: b / 1000 });
      seek(edgeOf([a, b]));
    };
    stopDrag.current = cleanup;
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', finish);
    el.addEventListener('pointercancel', finish);
  };
  const film = placed.filter((p) => !p.clip);
  /* where each pin is drawn, left to right: a name runs up to the next pin */
  const xs = film.map((p) => (moving?.id === p.marker.id ? moving.ms : p.ms) * pxPerMs).sort((a, b) => a - b);
  return (
    <>
      {/* a note over a range: a band in its color from its start to its end, its first line in it. Dragged by its
          middle it moves, by an edge that end moves; a click goes to its start and opens its card. */}
      {film.map((p) => {
        if (p.endMs == null) return null;
        const live = span?.id === p.marker.id ? span : null;
        const a = live ? live.a : p.ms;
        const b = live ? live.b : p.endMs;
        const x = a * pxPerMs;
        const w = Math.max(6, (b - a) * pxPerMs);
        const c = MARKER_PAINT[p.marker.color];
        const on = open?.id === p.marker.id;
        return (
          <div
            key={`band:${p.marker.id}`}
            data-marker={p.marker.id}
            data-note-band={p.marker.id}
            aria-label={labelOf(p.marker) || undefined}
            title={`${labelOf(p.marker)}\n${formatTimecode(a)} – ${formatTimecode(b)}\n拖中间移动，拖两头改起止`}
            className="absolute inset-y-[1px] z-[1] flex cursor-grab items-center overflow-hidden rounded-[3px] active:cursor-grabbing"
            style={{ left: x, width: w, pointerEvents: 'auto', background: `${c}55`, boxShadow: on ? `0 0 0 1.5px #fff` : undefined }}
            onPointerDown={(e) => pressBand(e, p, 'move')}
            onPointerEnter={() => { if (!span) guide({ ms: a, color: c, held: false }); }}
            onPointerLeave={() => { if (!span) guide(null); }}
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); openAt(e.currentTarget, p, true); }}
          >
            <span className="pointer-events-none truncate whitespace-nowrap pl-[9px] pr-[9px] text-[10px] font-medium leading-none" style={{ color: '#111' }}>
              {labelOf(p.marker)}
            </span>
            {(['start', 'end'] as const).map((edge) => (
              <span
                key={edge}
                data-note-edge={edge}
                className="absolute inset-y-0 w-[7px] cursor-ew-resize"
                style={{ [edge === 'start' ? 'left' : 'right']: 0, background: c }}
                onPointerDown={(e) => pressBand(e, p, edge)}
              />
            ))}
          </div>
        );
      })}
      {film.map((p) => {
        if (p.endMs != null) return null;
        const ms = moving?.id === p.marker.id ? moving.ms : p.ms;
        const x = ms * pxPerMs;
        const on = open?.id === p.marker.id;
        const tagged = moving?.id === p.marker.id || (hover === p.marker.id && !on);
        const room = Math.min(160, (xs.find((o) => o > x) ?? widthPx) - x - 14);
        return (
          <div
            key={p.marker.id}
            className="absolute inset-y-0 z-[2] flex w-[14px] -translate-x-1/2 cursor-ew-resize items-center justify-center"
            /* one at the very start is drawn whole, a few px in (its line stays on the moment) */
            style={{ left: Math.max(x, 7) }}
            data-marker={p.marker.id}
            aria-label={labelOf(p.marker) || undefined}
            onPointerDown={(e) => press(e, p)}
            onPointerEnter={() => {
              setHover(p.marker.id);
              if (!moving) guide({ ms: p.ms, color: MARKER_PAINT[p.marker.color], held: false });
            }}
            onPointerLeave={() => {
              setHover((h) => (h === p.marker.id ? null : h));
              if (!moving) guide(null);
            }}
            onClick={(e) => {
              /* a click: there, and its card */
              e.stopPropagation();
              if (wasDragged.current) { wasDragged.current = false; return; }
              seek(p.ms);
              openAt(e.currentTarget, p);
            }}
            onDoubleClick={(e) => e.stopPropagation()}
            onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); openAt(e.currentTarget, p, true); }}
          >
            <MarkerGlyph size={12} fill={MARKER_PAINT[p.marker.color]} ring={on} />
            {tagged ? (
              <span className="absolute inset-y-0 left-1/2">
                <MarkerTag marker={p.marker} ms={ms} flip={x > widthPx - 180} />
              </span>
            ) : labelOf(p.marker) && room >= 16 ? (
              /* its name beside it, as far as the next pin */
              <span
                className="pointer-events-none absolute left-[12px] top-1/2 -translate-y-1/2 truncate whitespace-nowrap text-[10px] leading-none"
                style={{ maxWidth: room, color: 'var(--text-muted)' }}
                data-marker-name=""
              >
                {labelOf(p.marker)}
              </span>
            ) : null}
          </div>
        );
      })}
      {card}
    </>
  );
}

/** A clip's markers on its row: notches along the bottom of the clip, where each moment of its file is. */
export function ClipMarkers({ placed, pxPerMs, height, actions, onSeek }: {
  /** this track's clip markers */
  placed: readonly PlacedMarker[];
  pxPerMs: number;
  height: number;
  actions: MarkerActions;
  onSeek: (ms: number) => void;
}) {
  const t = useT();
  const { openAt, card } = useMarkerCard(placed, actions);
  if (!placed.length) return card;
  return (
    <>
      {placed.map((p) => (
        <div
          key={p.marker.id}
          className="absolute z-[15] cursor-pointer"
          data-clip-marker={p.marker.id}
          style={{ left: p.ms * pxPerMs - 4, top: height - 10, width: 8, height: 9 }}
          title={`${p.marker.name || t('editorTools.markerUntitled')} · ${formatTimecode(p.ms)}`}
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            e.stopPropagation();
            onSeek(p.ms);
            openAt(e.currentTarget, p);
          }}
          onDoubleClick={(e) => e.stopPropagation()}
          onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); openAt(e.currentTarget, p, true); }}
        >
          <svg width="8" height="9" viewBox="0 0 8 9" aria-hidden className="block">
            <path d="M0 9 L4 1 L8 9 Z" fill={MARKER_PAINT[p.marker.color]} stroke="rgba(0,0,0,0.45)" strokeWidth="0.8" />
          </svg>
        </div>
      ))}
      {card}
    </>
  );
}
