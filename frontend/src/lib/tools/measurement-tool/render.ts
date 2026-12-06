import { ellipsePoints, orderQuad, type Mat3, type Vec } from './geometry';
import { lengthText, planeLength, valueText, type Doc } from './model';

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
			label(ctx, text, mid(a, b), normal(a, b), SCALE_COLOR, px);
		}
	}

	for (const m of doc.measures) {
		const pts = m.pts.map(toDisp);
		if (pts.some((p) => !p)) continue;
		const [a, b, c2] = pts as Vec[];
		const sel = o.selected === m.id;
		const w = (sel ? 3 : 2) * px;
		const text = (o.names && m.name ? `${m.name}: ` : '') + valueText(m, o.H, o.mpu, doc.unit);
		if (m.kind === 'distance' && b) {
			halo(ctx, () => line(ctx, a, b), w, px);
			line(ctx, a, b);
			stroke(ctx, m.color, w);
			ticks(ctx, a, b, 7 * px, m.color, w);
			label(ctx, text, mid(a, b), normal(a, b), m.color, px);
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
				label(ctx, text, { x: v.x + dir.x * (r + 4 * px), y: v.y + dir.y * (r + 4 * px) }, dir, m.color, px);
			}
		}
	}

	for (const g of doc.groups) {
		const sel = o.selected === g.id;
		g.pts.forEach((p0, i) => {
			const p = toDisp(p0);
			if (!p) return;
			marker(ctx, p, String(i + 1), g.color, px, sel);
		});
	}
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

function ticks(ctx: CanvasRenderingContext2D, a: Vec, b: Vec, len: number, color: string, width: number) {
	const n = normal(a, b);
	ctx.beginPath();
	for (const p of [a, b]) {
		ctx.moveTo(p.x - n.x * len, p.y - n.y * len);
		ctx.lineTo(p.x + n.x * len, p.y + n.y * len);
	}
	stroke(ctx, color, width);
}

/** A rounded label next to `at`, pushed out along `dir`. */
function label(ctx: CanvasRenderingContext2D, text: string, at: Vec, dir: Vec, color: string, px: number) {
	const size = 12 * px;
	ctx.font = `600 ${size}px ${FONT}`;
	const w = ctx.measureText(text).width + 12 * px;
	const h = size + 8 * px;
	// Move the box out until its nearest edge sits a few pixels from the anchor.
	const reach = Math.abs(dir.x) * (w / 2) + Math.abs(dir.y) * (h / 2) + 5 * px;
	const cx = at.x + dir.x * reach;
	const cy = at.y + dir.y * reach;
	ctx.beginPath();
	ctx.roundRect(cx - w / 2, cy - h / 2, w, h, 4 * px);
	ctx.fillStyle = 'rgba(255,255,255,0.92)';
	ctx.fill();
	ctx.strokeStyle = color;
	ctx.lineWidth = 1.25 * px;
	ctx.stroke();
	ctx.fillStyle = '#1e293b';
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	ctx.fillText(text, cx, cy + 0.5 * px);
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
