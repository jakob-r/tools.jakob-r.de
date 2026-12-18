import { ellipsePoints, orderQuad, type Mat3, type Vec } from './geometry';
import { areaText, imageOutline, lengthText, planeLength, shapeArea, valueText, type Doc } from './model';

export type Overlay = {
	doc: Doc;
	/** Image pixels → corrected plane, for the values. */
	H: Mat3;
	mpu: number | null;
	/** Image pixels → the coordinates being drawn in; null for points that cannot be shown. */
	toDisp: (p: Vec) => Vec | null;
	/** Drawing units per screen (or export) pixel, so strokes and text keep their size. */
	px: number;
	selected: string | null;
	/** Show the scale line and the reference shape (editing); export leaves the reference out. */
	editing: boolean;
	/** Names in labels. */
	names: boolean;
};

const FONT = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif';
export const SCALE_COLOR = '#db2777';
export const CORRECTION_COLOR = '#10b981';

export function drawOverlay(ctx: CanvasRenderingContext2D, o: Overlay) {
	const { doc, toDisp, px } = o;
	const labels: Pending[] = [];
	const obstacles: Box[] = [];
	ctx.lineCap = 'round';
	ctx.lineJoin = 'round';

	const c = doc.correction;
	if (c && o.editing) {
		const pts = (c.kind === 'quad' ? (c.pts.length === 4 ? orderQuad(c.pts) : c.pts) : ellipsePoints(c)).map(toDisp);
		if (pts.every((p) => p)) {
			poly(ctx, pts as Vec[], c.kind === 'ellipse' || c.pts.length === 4);
			ctx.fillStyle = 'rgba(16,185,129,0.08)';
			if (c.kind === 'ellipse' || c.pts.length === 4) ctx.fill();
			stroke(ctx, CORRECTION_COLOR, (o.selected === 'correction' ? 2.5 : 1.75) * px, [6 * px, 4 * px]);
		}
	}

	const s = doc.scale;
	if (s && s.pts.length === 2) {
		const a = toDisp(s.pts[0]);
		const b = toDisp(s.pts[1]);
		if (a && b) {
			const w = (o.selected === 'scale' ? 3 : 2) * px;
			line(ctx, a, b);
			stroke(ctx, SCALE_COLOR, w, [8 * px, 5 * px]);
			ticks(ctx, a, b, 7 * px, SCALE_COLOR, w);
			const len = planeLength(o.H, s.pts[0], s.pts[1]);
			const text = s.length ? `Scale ${fmtLen(s.length)} ${s.unit}` : `Scale · ${lengthText(len, null, doc.unit)}`;
			label(labels, ctx, text, mid(a, b), normal(a, b), SCALE_COLOR, px);
		}
	}

	for (const sh of doc.shapes) {
		const outline = imageOutline(o.H, sh)?.map(toDisp);
		if (!outline || outline.some((p) => !p)) continue;
		const pts = outline as Vec[];
		const sel = o.selected === sh.id;
		const w = (sel ? 3 : 2) * px;
		poly(ctx, pts, true);
		ctx.fillStyle = withAlpha(sh.color, sel ? 0.22 : 0.14);
		ctx.fill();
		halo(ctx, () => poly(ctx, pts, true), w, px);
		poly(ctx, pts, true);
		stroke(ctx, sh.color, w);
		const text = (o.names && sh.name ? `${sh.name}: ` : '') + areaText(shapeArea(o.H, sh), o.mpu, doc.unit);
		label(labels, ctx, text, areaCentroid(pts), { x: 0, y: 0 }, sh.color, px);
	}

	for (const m of doc.measures) {
		const pts = m.pts.map(toDisp);
		if (pts.some((p) => !p)) continue;
		const [a, b, c2] = pts as Vec[];
		const sel = o.selected === m.id;
		const w = (sel ? 3 : 2) * px;
		const text = (o.names && m.name ? `${m.name}: ` : '') + valueText(m, o.H, o.mpu, doc.unit);
		if (m.kind === 'distance' && b) {
			const path = pts as Vec[];
			halo(ctx, () => poly(ctx, path, false), w, px);
			poly(ctx, path, false);
			stroke(ctx, m.color, w);
			const end = path[path.length - 1];
			ticks(ctx, a, b, 7 * px, m.color, w, [a]);
			ticks(ctx, path[path.length - 2], end, 7 * px, m.color, w, [end]);
			// Paths: small dots at the bends, the label on the middle segment.
			for (const p of path.slice(1, -1)) {
				ctx.beginPath();
				ctx.arc(p.x, p.y, 2.5 * px, 0, Math.PI * 2);
				ctx.fillStyle = m.color;
				ctx.fill();
			}
			const k = Math.floor((path.length - 1) / 2);
			label(labels, ctx, text, mid(path[k], path[k + 1]), normal(path[k], path[k + 1]), m.color, px);
		} else if (m.kind === 'angle') {
			const v = b;
			const arms = c2 ? [a, c2] : [a];
			halo(
				ctx,
				() => {
					ctx.beginPath();
					for (const p of arms) {
						ctx.moveTo(v.x, v.y);
						ctx.lineTo(p.x, p.y);
					}
				},
				w,
				px
			);
			ctx.beginPath();
			for (const p of arms) {
				ctx.moveTo(v.x, v.y);
				ctx.lineTo(p.x, p.y);
			}
			stroke(ctx, m.color, w);
			if (c2) {
				const t1 = Math.atan2(a.y - v.y, a.x - v.x);
				const t2 = Math.atan2(c2.y - v.y, c2.x - v.x);
				let d = t2 - t1;
				while (d > Math.PI) d -= Math.PI * 2;
				while (d < -Math.PI) d += Math.PI * 2;
				const r = Math.min(30 * px, 0.45 * Math.min(dist(a, v), dist(c2, v)));
				ctx.beginPath();
				ctx.arc(v.x, v.y, r, t1, t1 + d, d < 0);
				stroke(ctx, m.color, 1.5 * px);
				const tb = t1 + d / 2;
				const dir = { x: Math.cos(tb), y: Math.sin(tb) };
				// Wide-open angles put the label on the outside so it does not cover the arms.
				label(labels, ctx, text, { x: v.x + dir.x * (r + 4 * px), y: v.y + dir.y * (r + 4 * px) }, dir, m.color, px);
			}
		}
	}

	for (const g of doc.groups) {
		const sel = o.selected === g.id;
		g.pts.forEach((p0, i) => {
			const p = toDisp(p0);
			if (!p) return;
			marker(ctx, p, String(i + 1), g.color, px, sel);
			const r = 11 * px;
			obstacles.push({ x0: p.x - r, y0: p.y - r, x1: p.x + r, y1: p.y + r });
		});
	}

	// Labels go last, on top of everything, each where it overlaps nothing placed before it.
	placeLabels(ctx, labels, obstacles, px);
}

/** `#rrggbb` with an alpha. */
function withAlpha(hex: string, a: number) {
	const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
	return m ? `rgba(${parseInt(m[1], 16)},${parseInt(m[2], 16)},${parseInt(m[3], 16)},${a})` : hex;
}

/** Center of mass of a polygon (falls back to the vertex mean when it is degenerate). */
function areaCentroid(pts: Vec[]): Vec {
	let a = 0;
	let x = 0;
	let y = 0;
	for (let i = 0; i < pts.length; i++) {
		const p = pts[i];
		const q = pts[(i + 1) % pts.length];
		const c = p.x * q.y - q.x * p.y;
		a += c;
		x += (p.x + q.x) * c;
		y += (p.y + q.y) * c;
	}
	if (Math.abs(a) < 1e-9) return { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length };
	return { x: x / (3 * a), y: y / (3 * a) };
}

const fmtLen = (v: number) => (Math.round(v * 1000) / 1000).toString();
const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);
const mid = (a: Vec, b: Vec): Vec => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** Unit normal of a–b pointing up (or left), where labels go. */
function normal(a: Vec, b: Vec): Vec {
	const l = dist(a, b) || 1;
	let n = { x: (a.y - b.y) / l, y: (b.x - a.x) / l };
	if (n.y > 0 || (n.y === 0 && n.x > 0)) n = { x: -n.x, y: -n.y };
	return n;
}

function line(ctx: CanvasRenderingContext2D, a: Vec, b: Vec) {
	ctx.beginPath();
	ctx.moveTo(a.x, a.y);
	ctx.lineTo(b.x, b.y);
}

function poly(ctx: CanvasRenderingContext2D, pts: Vec[], closed: boolean) {
	ctx.beginPath();
	pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
	if (closed) ctx.closePath();
}

function stroke(ctx: CanvasRenderingContext2D, color: string, width: number, dash: number[] = []) {
	ctx.setLineDash(dash);
	ctx.strokeStyle = color;
	ctx.lineWidth = width;
	ctx.stroke();
	ctx.setLineDash([]);
}

/** A white outline under a line, so it stays visible on any photo. */
function halo(ctx: CanvasRenderingContext2D, trace: () => void, width: number, px: number) {
	trace();
	stroke(ctx, 'rgba(255,255,255,0.85)', width + 3 * px);
}

function ticks(ctx: CanvasRenderingContext2D, a: Vec, b: Vec, len: number, color: string, width: number, at: Vec[] = [a, b]) {
	const n = normal(a, b);
	ctx.beginPath();
	for (const p of at) {
		ctx.moveTo(p.x - n.x * len, p.y - n.y * len);
		ctx.lineTo(p.x + n.x * len, p.y + n.y * len);
	}
	stroke(ctx, color, width);
}

type Box = { x0: number; y0: number; x1: number; y1: number };
type Pending = { text: string; at: Vec; dir: Vec; color: string; w: number; h: number };

const LABEL_SIZE = 12;

/** Queues a rounded label next to `at`, ideally pushed out along `dir`. */
function label(labels: Pending[], ctx: CanvasRenderingContext2D, text: string, at: Vec, dir: Vec, color: string, px: number) {
	ctx.font = `600 ${LABEL_SIZE * px}px ${FONT}`;
	const w = ctx.measureText(text).width + 12 * px;
	const h = (LABEL_SIZE + 8) * px;
	labels.push({ text, at, dir, color, w, h });
}

const overlaps = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

/**
 * Greedy placement: each label tries spots near its anchor, cheapest first (its own side, then
 * slid along the line, then the other side, then further out), and takes the first that is free.
 * A label that had to move away from its anchor gets a thin leader line back to it.
 */
function placeLabels(ctx: CanvasRenderingContext2D, labels: Pending[], obstacles: Box[], px: number) {
	const placed: Box[] = [...obstacles];
	const gap = 3 * px;
	const boxes: { l: Pending; c: Vec }[] = [];
	for (const l of labels) {
		const { at, w, h } = l;
		// A zero direction means "on the anchor itself" (area labels), else above it.
		const centered = !l.dir.x && !l.dir.y;
		const dir = centered ? { x: 0, y: -1 } : l.dir;
		const t = { x: -dir.y, y: dir.x };
		// Distance from the anchor to the box edge along `d`, plus a small margin.
		const reach = (d: Vec) => Math.abs(d.x) * (w / 2) + Math.abs(d.y) * (h / 2) + 5 * px;
		const candidates: { c: Vec; cost: number }[] = [];
		for (const side of [1, -1])
			for (let ring = 0; ring < 6; ring++)
				for (const slide of [0, 0.6, -0.6, 1.2, -1.2]) {
					const d = { x: dir.x * side, y: dir.y * side };
					const out = reach(d) + ring * (h + gap);
					const along = slide * (Math.abs(t.x) * w + Math.abs(t.y) * h);
					candidates.push({
						c: { x: at.x + d.x * out + t.x * along, y: at.y + d.y * out + t.y * along },
						cost: ring * 2 + Math.abs(slide) + (side < 0 ? 1.5 : 0)
					});
				}
		if (centered) candidates.push({ c: at, cost: -1 });
		candidates.sort((a, b) => a.cost - b.cost);
		const boxAt = (c: Vec): Box => ({ x0: c.x - w / 2 - gap, y0: c.y - h / 2 - gap, x1: c.x + w / 2 + gap, y1: c.y + h / 2 + gap });
		const best = candidates.find(({ c }) => !placed.some((b) => overlaps(boxAt(c), b))) ?? candidates[0];
		const c = best.c;
		placed.push(boxAt(c));
		if (best !== candidates[0]) {
			// Leader from the anchor to the nearest point of the box.
			const nx = Math.max(c.x - w / 2, Math.min(at.x, c.x + w / 2));
			const ny = Math.max(c.y - h / 2, Math.min(at.y, c.y + h / 2));
			if (Math.hypot(nx - at.x, ny - at.y) > 8 * px) {
				ctx.beginPath();
				ctx.moveTo(at.x, at.y);
				ctx.lineTo(nx, ny);
				stroke(ctx, 'rgba(255,255,255,0.85)', 3 * px);
				ctx.beginPath();
				ctx.moveTo(at.x, at.y);
				ctx.lineTo(nx, ny);
				stroke(ctx, l.color, 1 * px);
			}
		}
		boxes.push({ l, c });
	}
	// Boxes after all leader lines, so no leader crosses a label.
	for (const { l, c } of boxes) {
		const { w, h } = l;
		ctx.font = `600 ${LABEL_SIZE * px}px ${FONT}`;
		ctx.beginPath();
		ctx.roundRect(c.x - w / 2, c.y - h / 2, w, h, 4 * px);
		ctx.fillStyle = 'rgba(255,255,255,0.92)';
		ctx.fill();
		ctx.strokeStyle = l.color;
		ctx.lineWidth = 1.25 * px;
		ctx.stroke();
		ctx.fillStyle = '#1e293b';
		ctx.textAlign = 'center';
		ctx.textBaseline = 'middle';
		ctx.fillText(l.text, c.x, c.y + 0.5 * px);
	}
}

function marker(ctx: CanvasRenderingContext2D, p: Vec, text: string, color: string, px: number, sel: boolean) {
	const r = (text.length > 2 ? 11 : 9) * px;
	ctx.beginPath();
	ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
	ctx.fillStyle = color;
	ctx.fill();
	ctx.strokeStyle = sel ? '#1e293b' : '#fff';
	ctx.lineWidth = (sel ? 2.5 : 1.75) * px;
	ctx.stroke();
	ctx.font = `700 ${(text.length > 2 ? 9 : 10) * px}px ${FONT}`;
	ctx.fillStyle = '#fff';
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	ctx.fillText(text, p.x, p.y + 0.5 * px);
}
