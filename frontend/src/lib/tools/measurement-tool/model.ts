import { angleAt, apply, dist, fmt, invert, polygonArea, referenceMpu, units, type Correction, type Mat3, type Unit, type Vec } from './geometry';

/** All points are in pixels of the original image, whatever view is shown. */
export type Measure = {
	id: string;
	kind: 'distance' | 'angle';
	name: string;
	color: string;
	/** Distance: two or more points along a path. Angle: arm, vertex, arm. */
	pts: Vec[];
};

export type ShapeKind = 'rect' | 'ellipse' | 'polygon';

/**
 * An area. Rectangles and ellipses are true to form on the corrected plane, so on a tilted
 * photo they show up as trapezoids and skewed ovals in the original view.
 */
export type Shape = {
	id: string;
	kind: ShapeKind;
	name: string;
	color: string;
	/** Rectangle and ellipse: two opposite corners of the (bounding) rectangle. Polygon: its vertices. */
	pts: Vec[];
	/** Rectangle and ellipse: direction of the first side on the corrected plane, radians. */
	th: number;
};

export type Group = { id: string; name: string; color: string; pts: Vec[] };

export type ScaleRef = {
	pts: Vec[];
	/** Real length of the line, in `unit`; null until entered. */
	length: number | null;
	unit: Unit;
};

export type Doc = {
	measures: Measure[];
	shapes: Shape[];
	groups: Group[];
	scale: ScaleRef | null;
	correction: Correction | null;
	/** Unit for showing lengths. */
	unit: Unit;
};

export const palette = ['#6366f1', '#f97316', '#0d9488', '#db2777', '#ca8a04', '#0284c7', '#16a34a', '#9333ea'];

export const emptyDoc = (): Doc => ({ measures: [], shapes: [], groups: [], scale: null, correction: null, unit: 'cm' });

export const shapeNames: Record<ShapeKind, string> = { rect: 'Rectangle', ellipse: 'Ellipse', polygon: 'Polygon' };

/** Length in the corrected plane, in its (pixel-sized) units. */
export function planeLength(H: Mat3, a: Vec, b: Vec) {
	const p = apply(H, a);
	const q = apply(H, b);
	return p && q ? dist(p, q) : NaN;
}

/** Length of a path through all points, in plane units. */
export function pathLength(H: Mat3, pts: Vec[]) {
	let l = 0;
	for (let i = 1; i < pts.length; i++) l += planeLength(H, pts[i - 1], pts[i]);
	return l;
}

/** Meters per corrected-plane unit, or null while there is no complete scale. A scale line wins over the reference. */
export function metersPerUnit(doc: Doc, H: Mat3) {
	const s = doc.scale;
	if (s && s.length && s.pts.length >= 2) {
		const l = planeLength(H, s.pts[0], s.pts[1]);
		return l > 0 ? (s.length * units[s.unit]) / l : null;
	}
	return referenceMpu(doc.correction, H);
}

export function lengthText(planeLen: number, mpu: number | null, unit: Unit) {
	if (!isFinite(planeLen)) return '–';
	return mpu === null ? `${fmt(planeLen)} px` : `${fmt((planeLen * mpu) / units[unit])} ${unit}`;
}

export function areaValue(planeArea: number, mpu: number | null, unit: Unit) {
	return mpu === null ? planeArea : (planeArea * mpu * mpu) / (units[unit] * units[unit]);
}

export function areaText(planeArea: number, mpu: number | null, unit: Unit) {
	if (!isFinite(planeArea)) return '–';
	return `${fmt(areaValue(planeArea, mpu, unit))} ${mpu === null ? 'px' : unit}²`;
}

export function angleOf(H: Mat3, pts: Vec[]) {
	const [a, v, b] = pts.map((p) => apply(H, p));
	return a && v && b ? angleAt(a, v, b) : NaN;
}

/** The measured value as shown, e.g. "1.25 m" or "47.3°". */
export function valueText(m: Measure, H: Mat3, mpu: number | null, unit: Unit) {
	if (m.kind === 'angle') {
		const a = angleOf(H, m.pts);
		return isFinite(a) ? `${fmt(a, 3)}°` : '–';
	}
	return lengthText(pathLength(H, m.pts), mpu, unit);
}

// --- Shapes -----------------------------------------------------------------------------

const sub = (a: Vec, b: Vec): Vec => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: Vec, b: Vec): Vec => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a: Vec, k: number): Vec => ({ x: a.x * k, y: a.y * k });
const dot = (a: Vec, b: Vec) => a.x * b.x + a.y * b.y;

/** Unit vectors along the box's sides on the corrected plane. */
export function boxAxes(th: number): [Vec, Vec] {
	return [
		{ x: Math.cos(th), y: Math.sin(th) },
		{ x: -Math.sin(th), y: Math.cos(th) }
	];
}

/**
 * The four corners (plane coordinates, in order around) of the rectangle with sides along `th`
 * and the diagonal `p`–`q`. `p` stays corner 0 and `q` corner 2.
 */
export function boxFromDiagonal(p: Vec, q: Vec, th: number): Vec[] {
	const [u, n] = boxAxes(th);
	const d = sub(q, p);
	return [p, add(p, mul(u, dot(d, u))), q, add(p, mul(n, dot(d, n)))];
}

/** Plane corners of a rectangle or ellipse's box; null when a point cannot be mapped. */
export function boxCorners(H: Mat3, s: Shape): Vec[] | null {
	const p = apply(H, s.pts[0]);
	const q = apply(H, s.pts[1]);
	return p && q ? boxFromDiagonal(p, q, s.th) : null;
}

/** Side lengths of a rectangle or ellipse's box, in plane units. */
export function boxSize(H: Mat3, s: Shape) {
	const c = boxCorners(H, s);
	return c ? { w: dist(c[0], c[1]), h: dist(c[0], c[3]) } : null;
}

/** The outline on the corrected plane (ellipses as a fine polygon). */
export function planeOutline(H: Mat3, s: Shape, n = 96): Vec[] | null {
	if (s.kind === 'polygon') {
		const out = s.pts.map((p) => apply(H, p));
		return out.every((p) => p) ? (out as Vec[]) : null;
	}
	const c = boxCorners(H, s);
	if (!c) return null;
	if (s.kind === 'rect') return c;
	const m = mul(add(c[0], c[2]), 0.5);
	const a = mul(sub(c[1], c[0]), 0.5);
	const b = mul(sub(c[3], c[0]), 0.5);
	const out: Vec[] = [];
	for (let i = 0; i < n; i++) {
		const t = (i / n) * Math.PI * 2;
		out.push(add(m, add(mul(a, Math.cos(t)), mul(b, Math.sin(t)))));
	}
	return out;
}

/** The outline in image pixels: straight sides stay straight, so only ellipses need sampling. */
export function imageOutline(H: Mat3, s: Shape): Vec[] | null {
	if (s.kind === 'polygon') return s.pts;
	const plane = planeOutline(H, s);
	if (!plane) return null;
	const Hinv = invert(H);
	const out = plane.map((p) => apply(Hinv, p));
	return out.every((p) => p) ? (out as Vec[]) : null;
}

export function shapeArea(H: Mat3, s: Shape) {
	if (s.kind === 'polygon') {
		const o = planeOutline(H, s);
		return o && o.length >= 3 ? polygonArea(o) : NaN;
	}
	const b = boxSize(H, s);
	if (!b) return NaN;
	return s.kind === 'rect' ? b.w * b.h : (Math.PI * b.w * b.h) / 4;
}

export function shapePerimeter(H: Mat3, s: Shape) {
	if (s.kind === 'polygon') {
		const o = planeOutline(H, s);
		if (!o) return NaN;
		let l = 0;
		for (let i = 0; i < o.length; i++) l += dist(o[i], o[(i + 1) % o.length]);
		return l;
	}
	const b = boxSize(H, s);
	if (!b) return NaN;
	if (s.kind === 'rect') return 2 * (b.w + b.h);
	// Ramanujan's approximation; exact for circles, within 0.04 % for any ellipse.
	const a = b.w / 2;
	const c = b.h / 2;
	return Math.PI * (3 * (a + c) - Math.sqrt((3 * a + c) * (a + 3 * c)));
}

// --- Totals and table -------------------------------------------------------------------

export function totalLength(doc: Doc, H: Mat3) {
	return doc.measures.filter((m) => m.kind === 'distance').reduce((s, m) => s + pathLength(H, m.pts), 0);
}

export function totalArea(doc: Doc, H: Mat3) {
	return doc.shapes.reduce((s, x) => s + (shapeArea(H, x) || 0), 0);
}

/** Tab-separated table of everything measured, for pasting into a spreadsheet. */
export function table(doc: Doc, H: Mat3) {
	const mpu = metersPerUnit(doc, H);
	const len = (l: number) => (mpu === null ? fmt(l) : fmt((l * mpu) / units[doc.unit]));
	const lenUnit = mpu === null ? 'px' : doc.unit;
	const rows = [['Name', 'Type', 'Value', 'Unit']];
	for (const m of doc.measures) {
		if (m.kind === 'angle') rows.push([m.name, 'Angle', fmt(angleOf(H, m.pts), 4), '°']);
		else rows.push([m.name, m.pts.length > 2 ? 'Path' : 'Distance', len(pathLength(H, m.pts)), lenUnit]);
	}
	for (const s of doc.shapes) {
		rows.push([s.name, `${shapeNames[s.kind]} area`, fmt(areaValue(shapeArea(H, s), mpu, doc.unit)), `${lenUnit}²`]);
		rows.push([s.name, `${shapeNames[s.kind]} perimeter`, len(shapePerimeter(H, s)), lenUnit]);
	}
	for (const g of doc.groups) rows.push([g.name, 'Count', String(g.pts.length), '']);
	return rows.map((r) => r.join('\t')).join('\n');
}

/** Fills in what older saved documents lack and drops what is malformed. */
export function normalizeDoc(d: unknown): Doc {
	if (!d || typeof d !== 'object') throw new Error('Not a measurement document.');
	const o = d as Partial<Doc>;
	const isVec = (p: unknown): p is Vec =>
		!!p && typeof p === 'object' && Number.isFinite((p as Vec).x) && Number.isFinite((p as Vec).y);
	const vecs = (a: unknown) => (Array.isArray(a) && a.every(isVec) ? (a as Vec[]) : null);
	const str = (v: unknown, f: string) => (typeof v === 'string' ? v : f);
	const unit = (v: unknown): Unit => (typeof v === 'string' && v in units ? (v as Unit) : 'cm');
	const measures = (Array.isArray(o.measures) ? o.measures : []).filter(
		(m) => (m?.kind === 'distance' || m?.kind === 'angle') && vecs(m.pts) && m.pts.length >= 2
	);
	const shapes = (Array.isArray(o.shapes) ? o.shapes : [])
		.filter((s) => ['rect', 'ellipse', 'polygon'].includes(s?.kind) && vecs(s.pts) && s.pts.length >= 2)
		.map((s) => ({ ...s, th: Number.isFinite(s.th) ? s.th : 0 }));
	const groups = (Array.isArray(o.groups) ? o.groups : []).filter((g) => g && vecs(g.pts));
	for (const x of [...measures, ...shapes, ...groups]) {
		x.id = str(x.id, crypto.randomUUID());
		x.name = str(x.name, '');
		x.color = str(x.color, palette[0]);
	}
	const s = o.scale;
	const scale = s && vecs(s.pts) && s.pts.length === 2 ? { pts: s.pts, length: Number(s.length) > 0 ? Number(s.length) : null, unit: unit(s.unit) } : null;
	let correction: Correction | null = null;
	const c = o.correction as Correction | null | undefined;
	if (c?.kind === 'quad' && vecs(c.pts) && c.pts.length === 4) correction = { ...c, ratio: c.ratio > 0 ? c.ratio : 1 };
	else if (c?.kind === 'ellipse' && isVec(c.c) && c.r1 > 0 && c.r2 > 0) correction = { ...c, th: Number(c.th) || 0 };
	return { measures, shapes, groups, scale, correction, unit: unit(o.unit) };
}
