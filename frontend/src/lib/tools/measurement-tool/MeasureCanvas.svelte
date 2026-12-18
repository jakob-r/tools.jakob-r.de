<script lang="ts" module>
	export type Mode = 'select' | 'distance' | 'angle' | 'area' | 'count' | 'scale' | 'quad' | 'ellipse';
</script>

<script lang="ts">
	import { apply, dist, ellipseHandles, invert, segmentDistance, type Mat3, type Vec } from './geometry';
	import { boxAxes, boxCorners, boxFromDiagonal, imageOutline, palette, shapeNames, type Doc, type Shape, type ShapeKind } from './model';
	import { CORRECTION_COLOR, drawOverlay, SCALE_COLOR } from './render';
	import type { Picture } from './importImage';
	import type { Warped } from './warp';

	let {
		picture,
		warped,
		corrected,
		doc = $bindable(),
		H,
		mpu,
		mode = $bindable(),
		areaShape,
		selected = $bindable(),
		activeGroup,
		names,
		oncommit,
		onscale
	}: {
		picture: Picture;
		warped: Warped | null;
		/** Show the corrected image (annotations follow). */
		corrected: boolean;
		doc: Doc;
		H: Mat3;
		mpu: number | null;
		mode: Mode;
		/** What Area mode draws. */
		areaShape: ShapeKind;
		selected: string | null;
		activeGroup: string | null;
		names: boolean;
		/** A change is complete (for undo). */
		oncommit: () => void;
		/** A scale line was just drawn. */
		onscale: () => void;
	} = $props();

	type View = { s: number; ox: number; oy: number };
	type Handle =
		| { kind: 'measure'; id: string; i: number }
		| { kind: 'count'; id: string; i: number }
		/** Polygon vertex, or rectangle/ellipse box corner (0–3, in order around). */
		| { kind: 'shape'; id: string; i: number }
		| { kind: 'scale'; i: number }
		| { kind: 'quad'; i: number }
		| { kind: 'ellipse'; which: 'c' | 'r1' | 'r2' };
	type Drag =
		| { kind: 'pan'; x: number; y: number; ox: number; oy: number }
		| { kind: 'handle'; h: Handle; moved: boolean }
		/** Pressed on a point in a drawing mode: dragging moves it, a click draws there. */
		| { kind: 'pending'; h: Handle; x: number; y: number; shift: boolean }
		/** Moves a whole measure or shape; `at` is on the corrected plane, so true sizes stay. */
		| { kind: 'move'; id: string; from: Vec[]; at: Vec; moved: boolean }
		| { kind: 'draft'; x: number; y: number }
		| { kind: 'ellipse'; c: Vec }
		/** Drawing a rectangle or ellipse: `a` is the first corner on the plane. */
		| { kind: 'box'; id: string; a: Vec; x: number; y: number }
		/** Alt-dragging a box corner turns the box around its center (plane coordinates). */
		| { kind: 'rotate'; id: string; m: Vec; t0: number; a0: Vec; c0: Vec; th0: number; moved: boolean };

	let canvas: HTMLCanvasElement;
	let width = $state(0);
	let height = $state(0);
	let view = $state<View | null>(null);
	/** Points of the shape being drawn, in image pixels. */
	let draft = $state<Vec[]>([]);
	/** Pointer in image pixels (null outside or behind the horizon). */
	let pointer = $state<Vec | null>(null);
	let screen = $state<{ x: number; y: number } | null>(null);
	let hover = $state<'handle' | 'line' | ''>('');
	let space = $state(false);
	let drag = $state.raw<Drag | null>(null);

	const HIT = 9;
	/** Drawing modes that finish after a fixed number of clicks. Distance paths and polygons finish on demand. */
	const need: Partial<Record<Mode, number>> = { angle: 3, scale: 2, quad: 4 };

	const Hinv = $derived(invert(H));
	const toDisp = (p: Vec): Vec | null => (corrected ? apply(H, p) : p);
	const fromDisp = (q: Vec): Vec | null => (corrected ? apply(Hinv, q) : q);

	const bounds = $derived(
		corrected && warped
			? { x0: warped.x0, y0: warped.y0, w: warped.w, h: warped.h }
			: { x0: 0, y0: 0, w: picture.width, h: picture.height }
	);

	export function fit() {
		if (!width || !height) return;
		const b = bounds;
		const s = Math.min((width - 40) / b.w, (height - 40) / b.h);
		view = { s, ox: width / 2 - (b.x0 + b.w / 2) * s, oy: height / 2 - (b.y0 + b.h / 2) * s };
	}

	$effect(() => {
		if (!view && width && height) fit();
	});

	// Switching between the original and corrected view moves everything: refit.
	let lastCorrected: boolean | null = null;
	$effect(() => {
		const c = corrected;
		if (lastCorrected !== null && c !== lastCorrected) requestAnimationFrame(fit);
		lastCorrected = c;
	});

	$effect(() => {
		// Leaving a drawing mode drops an unfinished shape.
		void mode;
		void areaShape;
		draft = [];
	});

	function dispAt(e: { clientX: number; clientY: number }): Vec {
		const r = canvas.getBoundingClientRect();
		return { x: (e.clientX - r.left - view!.ox) / view!.s, y: (e.clientY - r.top - view!.oy) / view!.s };
	}

	/** Everything with a draggable point, in display coordinates. */
	function handles(): { h: Handle; p: Vec }[] {
		const out: { h: Handle; p: Vec }[] = [];
		const add = (h: Handle, src: Vec) => {
			const p = toDisp(src);
			if (p) out.push({ h, p });
		};
		const c = doc.correction;
		// The reference is edited in the original view only; in the corrected one it would move under the cursor.
		if (c && !corrected) {
			if (c.kind === 'quad') c.pts.forEach((p, i) => add({ kind: 'quad', i }, p));
			else {
				const [p1, p2] = ellipseHandles(c);
				add({ kind: 'ellipse', which: 'r1' }, p1);
				add({ kind: 'ellipse', which: 'r2' }, p2);
				add({ kind: 'ellipse', which: 'c' }, c.c);
			}
		}
		doc.scale?.pts.forEach((p, i) => add({ kind: 'scale', i }, p));
		for (const m of doc.measures) m.pts.forEach((p, i) => add({ kind: 'measure', id: m.id, i }, p));
		for (const s of doc.shapes) {
			if (s.kind === 'polygon') s.pts.forEach((p, i) => add({ kind: 'shape', id: s.id, i }, p));
			else
				boxCorners(H, s)?.forEach((c, i) => {
					const p = apply(Hinv, c);
					if (p) add({ kind: 'shape', id: s.id, i }, p);
				});
		}
		for (const g of doc.groups) g.pts.forEach((p, i) => add({ kind: 'count', id: g.id, i }, p));
		return out;
	}

	function hitHandle(w: Vec): Handle | null {
		const tol = HIT / view!.s;
		let best: { h: Handle; d: number } | null = null;
		// Later entries are drawn on top, so they win ties.
		for (const { h, p } of handles()) {
			const d = dist(w, p);
			if (d < tol && (!best || d <= best.d)) best = { h, d };
		}
		return best?.h ?? null;
	}

	/** Segments of a measure or shape outline, in display coordinates. */
	function segments(id: string): [Vec, Vec][] {
		const m = doc.measures.find((m) => m.id === id);
		if (m) {
			const pts = m.pts.map(toDisp);
			if (pts.some((p) => !p)) return [];
			const q = pts as Vec[];
			if (m.kind === 'angle') return q.length === 3 ? [[q[1], q[0]], [q[1], q[2]]] : [];
			return q.slice(1).map((p, i) => [q[i], p]);
		}
		const s = doc.shapes.find((s) => s.id === id);
		const o = s && imageOutline(H, s)?.map(toDisp);
		if (!o || o.some((p) => !p)) return [];
		const q = o as Vec[];
		return q.map((p, i) => [p, q[(i + 1) % q.length]]);
	}

	/** Measure or shape whose line passes under `w`. */
	function hitLine(w: Vec): string | null {
		const tol = HIT / view!.s;
		for (const id of [...doc.measures.map((m) => m.id), ...doc.shapes.map((s) => s.id)].reverse())
			if (segments(id).some(([a, b]) => segmentDistance(w, a, b) < tol)) return id;
		const s = doc.scale;
		if (s && s.pts.length === 2) {
			const [a, b] = s.pts.map(toDisp);
			if (a && b && segmentDistance(w, a, b) < tol) return 'scale';
		}
		return null;
	}

	/** Shape whose inside is under `w` (topmost first). */
	function hitInside(w: Vec): string | null {
		for (const s of [...doc.shapes].reverse()) {
			const o = imageOutline(H, s)?.map(toDisp);
			if (o && o.every((p) => p) && inPolygon(w, o as Vec[])) return s.id;
		}
		return null;
	}

	function inPolygon(p: Vec, pts: Vec[]) {
		let inside = false;
		for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
			const a = pts[i];
			const b = pts[j];
			if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
		}
		return inside;
	}

	const owner = (h: Handle) =>
		h.kind === 'measure' || h.kind === 'count' || h.kind === 'shape' ? h.id : h.kind === 'scale' ? 'scale' : 'correction';

	const plane = (p: Vec) => apply(H, p);
	const unplane = (p: Vec) => apply(Hinv, p);
	/** Points of a measure or shape that move together. */
	const itemPts = (id: string) => doc.measures.find((m) => m.id === id)?.pts ?? doc.shapes.find((s) => s.id === id)?.pts;

	/** In drawing modes, Shift keeps the new segment horizontal, vertical or at 15° steps on screen. */
	function snapped(src: Vec, e: { shiftKey: boolean }): Vec {
		const prev = draft.length ? draft[draft.length - 1] : null;
		if (!e.shiftKey || !prev) return src;
		const a = toDisp(prev);
		const b = toDisp(src);
		if (!a || !b) return src;
		const step = Math.PI / 12;
		const t = Math.round(Math.atan2(b.y - a.y, b.x - a.x) / step) * step;
		const l = dist(a, b);
		return fromDisp({ x: a.x + Math.cos(t) * l, y: a.y + Math.sin(t) * l }) ?? src;
	}

	function pointerdown(e: PointerEvent) {
		if (!view) return;
		canvas.setPointerCapture(e.pointerId);
		const w = dispAt(e);
		const pan = (): Drag => ({ kind: 'pan', x: e.clientX, y: e.clientY, ox: view!.ox, oy: view!.oy });
		if (e.button === 1 || e.button === 2 || space) {
			drag = pan();
			return;
		}
		let src = fromDisp(w);
		// Rectangles and ellipses are drawn by dragging, so a press on a point starts one there.
		if (mode === 'area' && areaShape !== 'polygon') {
			const at = snapTo(w);
			if (at) src = at;
		}
		// Existing points can be dragged in every mode, unless a shape is half drawn.
		const h = draft.length || (mode === 'area' && areaShape !== 'polygon') ? null : hitHandle(w);
		if (h) {
			if (h.kind === 'count' && e.altKey) {
				removeCount(h.id, h.i);
				return;
			}
			if ((h.kind === 'shape' || h.kind === 'measure') && e.altKey) {
				altHandle(h);
				return;
			}
			if (mode === 'select') {
				selected = owner(h);
				drag = { kind: 'handle', h, moved: false };
			} else drag = { kind: 'pending', h, x: e.clientX, y: e.clientY, shift: e.shiftKey };
			return;
		}
		if (mode === 'select') {
			const id = hitLine(w);
			selected = id ?? hitInside(w);
			const at = src && plane(src);
			const pts = id && id !== 'scale' ? itemPts(id) : null;
			if (at && id && pts) drag = { kind: 'move', id, from: pts.map((p) => ({ ...p })), at, moved: false };
			else drag = pan();
		} else if (mode === 'area' && areaShape !== 'polygon') {
			const a = src && plane(src);
			if (!a || !src) return;
			const n = doc.shapes.filter((s) => s.kind === areaShape).length + 1;
			const id = crypto.randomUUID();
			doc.shapes.push({ id, kind: areaShape, name: `${shapeNames[areaShape]} ${n}`, color: nextColor(), pts: [src, src], th: 0 });
			selected = id;
			drag = { kind: 'box', id, a, x: e.clientX, y: e.clientY };
		} else if (src) place(src, e);
	}

	/** An existing point under `w` (display coordinates), in image pixels, skipping `except`'s own points. */
	function snapTo(w: Vec, except?: string): Vec | null {
		const h = hitHandle(w);
		if (!h || (except && owner(h) === except)) return null;
		const at = handles().find((x) => JSON.stringify(x.h) === JSON.stringify(h));
		return at ? fromDisp(at.p) : null;
	}

	const nextColor = () => palette[(doc.measures.length + doc.shapes.length) % palette.length];

	/** Alt-click on a point: drops a polygon or path point; on a box corner, starts turning the box. */
	function altHandle(h: Extract<Handle, { kind: 'shape' | 'measure' }>) {
		if (h.kind === 'measure') {
			const m = doc.measures.find((m) => m.id === h.id);
			if (m?.kind === 'distance' && m.pts.length > 2) {
				m.pts.splice(h.i, 1);
				oncommit();
			}
			return;
		}
		const s = doc.shapes.find((s) => s.id === h.id);
		if (!s) return;
		selected = s.id;
		if (s.kind === 'polygon') {
			if (s.pts.length > 3) {
				s.pts.splice(h.i, 1);
				oncommit();
			}
			return;
		}
		const c = boxCorners(H, s);
		const ptr = pointer && plane(pointer);
		if (!c || !ptr) return;
		const m = { x: (c[0].x + c[2].x) / 2, y: (c[0].y + c[2].y) / 2 };
		drag = { kind: 'rotate', id: s.id, m, t0: Math.atan2(ptr.y - m.y, ptr.x - m.x), a0: c[0], c0: c[2], th0: s.th, moved: false };
	}

	/** A click in the current mode at `src`. */
	function place(src: Vec, e: { shiftKey: boolean; clientX: number; clientY: number }) {
		switch (mode) {
			case 'count': {
				let g = doc.groups.find((g) => g.id === activeGroup) ?? doc.groups[0];
				if (!g) return;
				g.pts.push(src);
				selected = g.id;
				oncommit();
				break;
			}
			case 'ellipse':
				doc.correction = { kind: 'ellipse', c: src, th: 0, r1: 1, r2: 1 };
				selected = 'correction';
				drag = { kind: 'ellipse', c: src };
				break;
			default: {
				const last = draft.length ? toDisp(draft[draft.length - 1]) : null;
				const here = toDisp(src);
				// Clicking the last point again (or a double click) finishes a path or polygon;
				// elsewhere it would only give a zero-length segment.
				if (last && here && dist(last, here) * view!.s < 3) {
					if (open() && draft.length >= minPts()) finishDraft();
					return;
				}
				// Clicking the first point closes a polygon.
				const first = toDisp(draft[0] ?? src);
				if (mode === 'area' && draft.length >= 3 && first && here && dist(first, here) * view!.s < HIT) {
					finishDraft();
					return;
				}
				draft = [...draft, snapped(src, e)];
				const n = need[mode];
				if (n && draft.length >= n) finishDraft();
				else drag = { kind: 'draft', x: e.clientX, y: e.clientY };
			}
		}
	}

	/** Drafts that take any number of points: distance paths and polygons. */
	const open = () => mode === 'distance' || (mode === 'area' && areaShape === 'polygon');
	const minPts = () => (mode === 'distance' ? 2 : 3);

	function pointermove(e: PointerEvent) {
		if (!view) return;
		const r = canvas.getBoundingClientRect();
		screen = { x: e.clientX - r.left, y: e.clientY - r.top };
		const w = dispAt(e);
		const src = fromDisp(w);
		pointer = src && draft.length ? snapped(src, e) : src;
		if (!drag) {
			hover = hitHandle(w) ? 'handle' : mode === 'select' && hitLine(w) ? 'line' : '';
			return;
		}
		if (drag.kind === 'pending' && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 4) {
			selected = owner(drag.h);
			drag = { kind: 'handle', h: drag.h, moved: false };
		}
		switch (drag.kind) {
			case 'pan':
				view = { ...view, ox: drag.ox + e.clientX - drag.x, oy: drag.oy + e.clientY - drag.y };
				break;
			case 'handle':
				if (src) {
					moveHandle(drag.h, src);
					drag.moved = true;
				}
				break;
			case 'move': {
				const q = src && plane(src);
				if (!q) break;
				const { id, from, at } = drag;
				const moved = from.map((p0) => {
					const p = plane(p0);
					return p && unplane({ x: p.x + q.x - at.x, y: p.y + q.y - at.y });
				});
				if (moved.some((p) => !p)) break;
				const item = doc.measures.find((m) => m.id === id) ?? doc.shapes.find((s) => s.id === id);
				if (item) item.pts = moved as Vec[];
				drag.moved = true;
				break;
			}
			case 'box': {
				const did = drag.id;
				const s = doc.shapes.find((s) => s.id === did);
				const snap = e.shiftKey ? null : snapTo(w, did);
				let q = plane(snap ?? src ?? { x: NaN, y: NaN });
				if (!s || !q || !isFinite(q.x)) break;
				if (e.shiftKey) {
					// Square or circle on the corrected plane.
					const [u, n] = boxAxes(s.th);
					const d = { x: q.x - drag.a.x, y: q.y - drag.a.y };
					const du = d.x * u.x + d.y * u.y;
					const dn = d.x * n.x + d.y * n.y;
					const k = Math.max(Math.abs(du), Math.abs(dn));
					const su = (du < 0 ? -1 : 1) * k;
					const sn = (dn < 0 ? -1 : 1) * k;
					q = { x: drag.a.x + u.x * su + n.x * sn, y: drag.a.y + u.y * su + n.y * sn };
				}
				const p1 = unplane(q);
				if (p1) s.pts = [s.pts[0], p1];
				break;
			}
			case 'rotate': {
				const did = drag.id;
				const s = doc.shapes.find((s) => s.id === did);
				const q = src && plane(src);
				if (!s || !q) break;
				const { m, a0, c0 } = drag;
				let d = Math.atan2(q.y - m.y, q.x - m.x) - drag.t0;
				// Shift turns in 15° steps.
				if (e.shiftKey) d = Math.round((drag.th0 + d) / (Math.PI / 12)) * (Math.PI / 12) - drag.th0;
				const rot = (p: Vec) => ({
					x: m.x + (p.x - m.x) * Math.cos(d) - (p.y - m.y) * Math.sin(d),
					y: m.y + (p.x - m.x) * Math.sin(d) + (p.y - m.y) * Math.cos(d)
				});
				const a = unplane(rot(a0));
				const c = unplane(rot(c0));
				if (a && c) {
					s.pts = [a, c];
					s.th = drag.th0 + d;
					drag.moved = true;
				}
				break;
			}
			case 'ellipse': {
				const c = doc.correction;
				if (src && c?.kind === 'ellipse') {
					const rr = dist(src, drag.c);
					doc.correction = { ...c, r1: rr, r2: rr };
				}
				break;
			}
		}
	}

	function pointerup(e: PointerEvent) {
		const d = drag;
		drag = null;
		if (!d || !view) return;
		if (d.kind === 'pending') {
			// Clicked right on an existing point: draw there, snapped onto it.
			const at = handles().find((x) => JSON.stringify(x.h) === JSON.stringify(d.h));
			const src = at && fromDisp(at.p);
			if (src && mode !== 'ellipse' && !(mode === 'area' && areaShape !== 'polygon')) place(src, { shiftKey: false, clientX: e.clientX, clientY: e.clientY });
			// `place` may start a new drag for the draft; a click must not leave it hanging.
			if (drag?.kind === 'draft') drag = null;
		} else if (d.kind === 'handle' || d.kind === 'move' || d.kind === 'rotate') {
			if (d.moved) oncommit();
		} else if (d.kind === 'box') {
			const s = doc.shapes.find((s) => s.id === d.id);
			const a = s && toDisp(s.pts[0]);
			const b = s && toDisp(s.pts[1]);
			// A click without a drag leaves nothing behind.
			if (!a || !b || Math.abs(a.x - b.x) * view.s < 4 || Math.abs(a.y - b.y) * view.s < 4) {
				doc.shapes = doc.shapes.filter((s) => s.id !== d.id);
				selected = null;
			} else oncommit();
		} else if (d.kind === 'ellipse') {
			const c = doc.correction;
			// A plain click leaves a small circle to adjust.
			if (c?.kind === 'ellipse' && c.r1 < 4 / view.s) doc.correction = { ...c, r1: 40 / view.s, r2: 40 / view.s };
			mode = 'select';
			oncommit();
		} else if (d.kind === 'draft' && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 6) {
			// Press, drag and release draws a line in one go (or the next polygon side).
			const src = fromDisp(dispAt(e));
			if (src) {
				draft = [...draft, snapped(src, e)];
				const n = need[mode];
				if ((n && draft.length >= n) || (mode === 'distance' && draft.length === 2)) finishDraft();
			}
		}
	}

	function moveHandle(h: Handle, p: Vec) {
		const c = doc.correction;
		if (h.kind === 'measure') {
			const m = doc.measures.find((m) => m.id === h.id);
			if (m) m.pts[h.i] = p;
		} else if (h.kind === 'shape') {
			const s = doc.shapes.find((s) => s.id === h.id);
			if (!s) return;
			if (s.kind === 'polygon') s.pts[h.i] = p;
			else {
				// A corner moves, the opposite one stays, the sides keep their direction.
				const q = plane(p);
				const c = boxCorners(H, s);
				if (!q || !c) return;
				const opp = c[(h.i + 2) % 4];
				const box = boxFromDiagonal(q, opp, s.th);
				// Corners 1 and 3 dragged: their diagonal gives the new corners 0 and 2.
				const [a, b] = h.i % 2 === 0 ? (h.i === 0 ? [q, opp] : [opp, q]) : h.i === 1 ? [box[1], box[3]] : [box[3], box[1]];
				const pa = unplane(a);
				const pb = unplane(b);
				if (pa && pb) s.pts = [pa, pb];
			}
		} else if (h.kind === 'count') {
			const g = doc.groups.find((g) => g.id === h.id);
			if (g) g.pts[h.i] = p;
		} else if (h.kind === 'scale' && doc.scale) doc.scale.pts[h.i] = p;
		else if (h.kind === 'quad' && c?.kind === 'quad') c.pts[h.i] = p;
		else if (h.kind === 'ellipse' && c?.kind === 'ellipse') {
			if (h.which === 'c') doc.correction = { ...c, c: p };
			else if (h.which === 'r1')
				doc.correction = { ...c, th: Math.atan2(p.y - c.c.y, p.x - c.c.x), r1: Math.max(1, dist(p, c.c)) };
			else {
				// Only the distance across the first axis counts.
				const r2 = Math.abs(-(p.x - c.c.x) * Math.sin(c.th) + (p.y - c.c.y) * Math.cos(c.th));
				doc.correction = { ...c, r2: Math.max(1, r2) };
			}
		}
	}

	function finishDraft() {
		const pts = draft;
		draft = [];
		drag = null;
		if (mode === 'distance' || mode === 'angle') {
			const kind = mode;
			const path = kind === 'distance' && pts.length > 2;
			const label = kind === 'angle' ? 'Angle' : path ? 'Path' : 'Distance';
			const n = doc.measures.filter((m) => m.kind === kind && (kind === 'angle' || m.pts.length > 2 === path)).length + 1;
			const id = crypto.randomUUID();
			doc.measures.push({ id, kind, name: `${label} ${n}`, color: nextColor(), pts });
			selected = id;
		} else if (mode === 'area') {
			const n = doc.shapes.filter((s) => s.kind === 'polygon').length + 1;
			const id = crypto.randomUUID();
			doc.shapes.push({ id, kind: 'polygon', name: `Polygon ${n}`, color: nextColor(), pts, th: 0 });
			selected = id;
		} else if (mode === 'scale') {
			doc.scale = { pts, length: doc.scale?.length ?? null, unit: doc.scale?.unit ?? doc.unit };
			selected = 'scale';
			mode = 'select';
			onscale();
		} else if (mode === 'quad') {
			doc.correction = { kind: 'quad', pts, ratio: doc.correction?.kind === 'quad' ? doc.correction.ratio : 1 };
			selected = 'correction';
			mode = 'select';
		}
		oncommit();
	}

	function removeCount(id: string, i: number) {
		const g = doc.groups.find((g) => g.id === id);
		if (!g) return;
		g.pts.splice(i, 1);
		oncommit();
	}

	function keydown(e: KeyboardEvent) {
		const t = e.target as HTMLElement;
		if (t.closest('input, select, textarea, [contenteditable]')) return;
		if (e.key === ' ') {
			space = true;
			e.preventDefault();
		} else if (e.key === 'Escape' || e.key === 'Enter') {
			// A path or polygon that is already complete is kept; anything shorter is dropped.
			if (draft.length && open() && draft.length >= minPts()) finishDraft();
			else if (draft.length) draft = [];
			else if (e.key === 'Escape') mode = 'select';
		}
	}

	/** Double click on a path or polygon side (Select mode): adds a point there. */
	function dblclick(e: MouseEvent) {
		if (!view || mode !== 'select') return;
		const w = dispAt(e);
		if (hitHandle(w)) return;
		const id = hitLine(w);
		const item = id && (doc.measures.find((m) => m.id === id && m.kind === 'distance') ?? doc.shapes.find((s) => s.id === id && s.kind === 'polygon'));
		if (!item) return;
		const segs = segments(item.id);
		let best = 0;
		segs.forEach(([a, b], i) => {
			if (segmentDistance(w, a, b) < segmentDistance(w, segs[best][0], segs[best][1])) best = i;
		});
		const src = fromDisp(w);
		if (!src) return;
		item.pts.splice(best + 1, 0, src);
		selected = item.id;
		oncommit();
	}

	function wheel(e: WheelEvent) {
		if (!view) return;
		e.preventDefault();
		const r = canvas.getBoundingClientRect();
		const mx = e.clientX - r.left;
		const my = e.clientY - r.top;
		// Trackpads scroll with two fingers and pinch with ctrl; mouse wheels always zoom.
		if (!e.ctrlKey && e.deltaMode === 0 && Math.abs(e.deltaX) > 0) {
			view = { ...view, ox: view.ox - e.deltaX, oy: view.oy - e.deltaY };
			return;
		}
		const f = Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : e.ctrlKey ? 0.01 : 0.0015));
		const base = Math.min((width - 40) / bounds.w, (height - 40) / bounds.h);
		const s = Math.min(64, Math.max(base / 8, view.s * f));
		const k = s / view.s;
		view = { s, ox: mx - (mx - view.ox) * k, oy: my - (my - view.oy) * k };
	}

	export function zoomBy(f: number) {
		if (!view) return;
		const s = Math.min(64, view.s * f);
		const k = s / view.s;
		view = { s, ox: width / 2 - (width / 2 - view.ox) * k, oy: height / 2 - (height / 2 - view.oy) * k };
	}

	$effect(() => draw());

	function draw() {
		const v = view;
		if (!canvas || !v || !width) return;
		// Read everything that should trigger a redraw.
		const o = {
			doc: $state.snapshot(doc) as Doc,
			H,
			mpu,
			toDisp,
			px: 1 / v.s,
			selected,
			editing: true,
			names
		};
		const pts = draft;
		const ptr = pointer;
		const scr = screen;
		const dpr = devicePixelRatio || 1;
		canvas.width = width * dpr;
		canvas.height = height * dpr;
		const ctx = canvas.getContext('2d')!;
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		ctx.fillStyle = '#f1f5f9';
		ctx.fillRect(0, 0, width, height);
		ctx.setTransform(dpr * v.s, 0, 0, dpr * v.s, dpr * v.ox, dpr * v.oy);
		const px = 1 / v.s;
		// Zoomed far in, show the pixels as they are: easier to place points precisely.
		ctx.imageSmoothingEnabled = v.s < 3;
		if (corrected && warped) ctx.drawImage(warped.canvas, warped.x0, warped.y0, warped.w, warped.h);
		else ctx.drawImage(picture.source, 0, 0, picture.width, picture.height);
		ctx.imageSmoothingEnabled = true;

		drawOverlay(ctx, o);

		// The shape being drawn, rubber-banded to the pointer.
		if (pts.length) {
			const chain = [...pts, ...(ptr ? [ptr] : [])].map(toDisp).filter((p): p is Vec => !!p);
			ctx.beginPath();
			chain.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
			if ((mode === 'quad' && chain.length === 4) || (mode === 'area' && chain.length >= 3)) ctx.closePath();
			if (mode === 'area' && chain.length >= 3) {
				ctx.fillStyle = 'rgba(99,102,241,0.08)';
				ctx.fill();
			}
			ctx.setLineDash(mode === 'distance' || mode === 'angle' ? [] : [6 * px, 4 * px]);
			ctx.strokeStyle = draftColor();
			ctx.lineWidth = 2 * px;
			ctx.stroke();
			ctx.setLineDash([]);
			for (const p of chain.slice(0, pts.length)) dot(ctx, p, px, '#fff', draftColor());
		}

		// Handles of the selected item, and the reference shape while it can be edited.
		for (const { h, p } of handles()) {
			const own = owner(h);
			if (h.kind === 'count') continue;
			if (own === selected || (own === 'correction' && (mode === 'quad' || mode === 'ellipse')))
				dot(ctx, p, px, '#fff', own === 'correction' ? CORRECTION_COLOR : own === 'scale' ? SCALE_COLOR : colorOf(own));
		}

		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
		if (scr && ptr && (mode !== 'select' || drag?.kind === 'handle') && drag?.kind !== 'pan')
			loupe(ctx, canvas, scr, dpr);
		scaleBar(ctx);
	}

	function draftColor() {
		return mode === 'scale' ? SCALE_COLOR : mode === 'quad' ? CORRECTION_COLOR : nextColor();
	}
	function colorOf(id: string) {
		return doc.measures.find((m) => m.id === id)?.color ?? doc.shapes.find((s) => s.id === id)?.color ?? '#334155';
	}

	function dot(ctx: CanvasRenderingContext2D, p: Vec, px: number, fill: string, stroke: string) {
		ctx.beginPath();
		ctx.arc(p.x, p.y, 5 * px, 0, Math.PI * 2);
		ctx.fillStyle = fill;
		ctx.fill();
		ctx.strokeStyle = stroke;
		ctx.lineWidth = 2 * px;
		ctx.stroke();
	}

	/** A magnified circle next to the cursor, for placing points precisely. */
	function loupe(ctx: CanvasRenderingContext2D, src: HTMLCanvasElement, at: { x: number; y: number }, dpr: number) {
		const R = 64;
		const zoom = 4;
		const r = R / zoom;
		// Up and to the left of the cursor, flipped near the edges.
		const cx = at.x - R - 24 < 0 ? at.x + R + 24 : at.x - R - 24;
		const cy = at.y - R - 24 < 0 ? at.y + R + 24 : at.y - R - 24;
		ctx.save();
		ctx.beginPath();
		ctx.arc(cx, cy, R, 0, Math.PI * 2);
		ctx.fillStyle = '#f1f5f9';
		ctx.fill();
		ctx.clip();
		ctx.imageSmoothingEnabled = false;
		ctx.drawImage(src, (at.x - r) * dpr, (at.y - r) * dpr, 2 * r * dpr, 2 * r * dpr, cx - R, cy - R, 2 * R, 2 * R);
		ctx.beginPath();
		ctx.moveTo(cx - R, cy);
		ctx.lineTo(cx - 4, cy);
		ctx.moveTo(cx + 4, cy);
		ctx.lineTo(cx + R, cy);
		ctx.moveTo(cx, cy - R);
		ctx.lineTo(cx, cy - 4);
		ctx.moveTo(cx, cy + 4);
		ctx.lineTo(cx, cy + R);
		ctx.strokeStyle = 'rgba(15,23,42,0.6)';
		ctx.lineWidth = 1;
		ctx.stroke();
		ctx.restore();
		ctx.beginPath();
		ctx.arc(cx, cy, R, 0, Math.PI * 2);
		ctx.strokeStyle = '#334155';
		ctx.lineWidth = 2;
		ctx.stroke();
	}

	/** Scale bar in real units once the scale is known (corrected view only: elsewhere it varies). */
	function scaleBar(ctx: CanvasRenderingContext2D) {
		if (mpu === null || !view || (doc.correction && !corrected)) return;
		const mPerScreenPx = mpu / view.s;
		const target = 120 * mPerScreenPx;
		const steps = [1, 2, 5];
		let unit = 1e-4;
		outer: for (let e = -4; e <= 6; e++)
			for (const s of steps) {
				unit = s * 10 ** e;
				if (unit >= target) break outer;
			}
		const len = unit / mPerScreenPx;
		const x = 12;
		const y = height - 14;
		ctx.fillStyle = 'rgba(255,255,255,0.85)';
		ctx.fillRect(x - 4, y - 16, len + 8, 22);
		ctx.strokeStyle = '#334155';
		ctx.lineWidth = 1.5;
		ctx.beginPath();
		ctx.moveTo(x, y - 4);
		ctx.lineTo(x, y);
		ctx.lineTo(x + len, y);
		ctx.lineTo(x + len, y - 4);
		ctx.stroke();
		ctx.fillStyle = '#334155';
		ctx.font = '11px ui-sans-serif, system-ui, sans-serif';
		ctx.textAlign = 'left';
		ctx.textBaseline = 'alphabetic';
		const text = unit >= 1000 ? `${unit / 1000} km` : unit >= 1 ? `${unit} m` : unit >= 0.01 ? `${+(unit * 100).toFixed(4)} cm` : `${+(unit * 1000).toFixed(4)} mm`;
		ctx.fillText(text, x + 2, y - 6);
	}

	const cursor = $derived(
		drag?.kind === 'pan' || space
			? 'grabbing'
			: hover === 'handle'
				? 'move'
				: mode === 'select'
					? hover === 'line'
						? 'move'
						: 'grab'
					: 'crosshair'
	);
</script>

<svelte:window onkeydown={keydown} onkeyup={(e) => e.key === ' ' && (space = false)} onblur={() => (space = false)} />

<div class="relative min-h-0 flex-1" bind:clientWidth={width} bind:clientHeight={height}>
	<canvas
		bind:this={canvas}
		class="absolute inset-0 size-full touch-none select-none"
		style="cursor: {cursor}"
		onpointerdown={pointerdown}
		onpointermove={pointermove}
		onpointerup={pointerup}
		onpointercancel={() => (drag = null)}
		onpointerleave={() => {
			pointer = null;
			screen = null;
		}}
		onwheel={wheel}
		ondblclick={dblclick}
		oncontextmenu={(e) => e.preventDefault()}
	></canvas>
</div>
