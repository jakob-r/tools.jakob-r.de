export type Vec = { x: number; y: number };
/** Row-major 3×3 matrix acting on (x, y, 1). */
export type Mat3 = number[];

export const IDENTITY: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

export const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);
export const mid = (a: Vec, b: Vec): Vec => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** Applies `m` to `p`; null for points on or behind the vanishing line. */
export function apply(m: Mat3, p: Vec): Vec | null {
	const w = m[6] * p.x + m[7] * p.y + m[8];
	if (!(w > 1e-12)) return null;
	return { x: (m[0] * p.x + m[1] * p.y + m[2]) / w, y: (m[3] * p.x + m[4] * p.y + m[5]) / w };
}

export function multiply(a: Mat3, b: Mat3): Mat3 {
	const r: Mat3 = [];
	for (let i = 0; i < 3; i++)
		for (let j = 0; j < 3; j++) r.push(a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j]);
	return r;
}

export function invert(m: Mat3): Mat3 {
	const [a, b, c, d, e, f, g, h, i] = m;
	const A = e * i - f * h;
	const B = -(d * i - f * g);
	const C = d * h - e * g;
	const det = a * A + b * B + c * C;
	const k = 1 / det;
	return [
		A * k,
		-(b * i - c * h) * k,
		(b * f - c * e) * k,
		B * k,
		(a * i - c * g) * k,
		-(a * f - c * d) * k,
		C * k,
		-(a * h - b * g) * k,
		(a * e - b * d) * k
	];
}

/** Normalizes so that `w` is positive at `p` (the sign of a homography is arbitrary). */
function orient(m: Mat3, p: Vec): Mat3 {
	const w = m[6] * p.x + m[7] * p.y + m[8];
	return w < 0 ? m.map((v) => -v) : m;
}

/** Homography that maps the four `from` points onto the four `to` points. */
export function homography(from: Vec[], to: Vec[]): Mat3 | null {
	// h33 = 1; solve the 8×8 system by Gaussian elimination with partial pivoting.
	const A: number[][] = [];
	for (let k = 0; k < 4; k++) {
		const { x, y } = from[k];
		const { x: u, y: v } = to[k];
		A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
		A.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
	}
	for (let c = 0; c < 8; c++) {
		let p = c;
		for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
		if (Math.abs(A[p][c]) < 1e-10) return null;
		[A[c], A[p]] = [A[p], A[c]];
		for (let r = 0; r < 8; r++) {
			if (r === c) continue;
			const f = A[r][c] / A[c][c];
			for (let k = c; k < 9; k++) A[r][k] -= f * A[c][k];
		}
	}
	const h = A.map((row, i) => row[8] / row[i]);
	return orient([...h, 1], centroid(from));
}

export function centroid(pts: Vec[]): Vec {
	return { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length };
}

/** Area of a simple polygon (shoelace). */
export function polygonArea(pts: Vec[]) {
	let a = 0;
	for (let i = 0; i < pts.length; i++) {
		const p = pts[i];
		const q = pts[(i + 1) % pts.length];
		a += p.x * q.y - q.x * p.y;
	}
	return Math.abs(a) / 2;
}

/** Angle at `v` between the rays to `a` and `b`, in degrees (0…180). */
export function angleAt(a: Vec, v: Vec, b: Vec) {
	const t = Math.atan2(a.y - v.y, a.x - v.x) - Math.atan2(b.y - v.y, b.x - v.x);
	let d = Math.abs((t * 180) / Math.PI) % 360;
	if (d > 180) d = 360 - d;
	return d;
}

/** Distance from `p` to the segment `a`–`b`. */
export function segmentDistance(p: Vec, a: Vec, b: Vec) {
	const dx = b.x - a.x;
	const dy = b.y - a.y;
	const l2 = dx * dx + dy * dy;
	const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
	return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

// --- Correction -------------------------------------------------------------------------

/** A shape the user knows the true form of, drawn as it appears in the image. */
export type Correction =
	| {
			kind: 'quad';
			/** Corners in any order. */
			pts: Vec[];
			/** True width ÷ height of the rectangle (1 for a square). */
			ratio: number;
			/** True width in `unit`, when known: then the reference also sets the scale. */
			real?: { w: number; unit: Unit } | null;
	  }
	| {
			kind: 'ellipse';
			c: Vec;
			/** Direction of the first axis, radians. */
			th: number;
			/** Semi-axes along `th` and perpendicular to it, in image pixels. */
			r1: number;
			r2: number;
			/** True diameter in `unit`, when known: then the reference also sets the scale. */
			real?: { d: number; unit: Unit } | null;
	  };

export function ellipseHandles(e: Extract<Correction, { kind: 'ellipse' }>): [Vec, Vec] {
	const { c, th, r1, r2 } = e;
	return [
		{ x: c.x + Math.cos(th) * r1, y: c.y + Math.sin(th) * r1 },
		{ x: c.x - Math.sin(th) * r2, y: c.y + Math.cos(th) * r2 }
	];
}

export function ellipsePoints(e: Extract<Correction, { kind: 'ellipse' }>, n = 72): Vec[] {
	const { c, th, r1, r2 } = e;
	const pts: Vec[] = [];
	for (let i = 0; i < n; i++) {
		const t = (i / n) * Math.PI * 2;
		const x = Math.cos(t) * r1;
		const y = Math.sin(t) * r2;
		pts.push({ x: c.x + x * Math.cos(th) - y * Math.sin(th), y: c.y + x * Math.sin(th) + y * Math.cos(th) });
	}
	return pts;
}

/**
 * Quad corners ordered top-left, top-right, bottom-right, bottom-left as they appear, so the
 * corrected image keeps roughly its orientation whatever order the corners were clicked in.
 */
export function orderQuad(pts: Vec[]): Vec[] {
	const c = centroid(pts);
	const sorted = [...pts].sort((a, b) => Math.atan2(a.y - c.y, a.x - c.x) - Math.atan2(b.y - c.y, b.x - c.x));
	// In y-down coordinates the top-left corner sits at about -135°.
	let start = 0;
	let best = Infinity;
	sorted.forEach((p, i) => {
		let d = Math.abs(Math.atan2(p.y - c.y, p.x - c.x) + (3 * Math.PI) / 4);
		d = Math.min(d, Math.PI * 2 - d);
		if (d < best) {
			best = d;
			start = i;
		}
	});
	return [...sorted.slice(start), ...sorted.slice(0, start)];
}

/**
 * Maps image pixels to a corrected plane in which the reference shape has its true form.
 * The reference keeps its position and roughly its size, so the corrected image stays in place.
 */
export function correctionMatrix(c: Correction | null): Mat3 {
	if (!c) return IDENTITY;
	if (c.kind === 'quad') {
		if (c.pts.length !== 4) return IDENTITY;
		const q = orderQuad(c.pts);
		const side = (dist(q[0], q[1]) + dist(q[1], q[2]) + dist(q[2], q[3]) + dist(q[3], q[0])) / 4;
		const r = Math.sqrt(c.ratio > 0 ? c.ratio : 1);
		const w = side * r;
		const h = side / r;
		const m = centroid(q);
		const target = [
			{ x: m.x - w / 2, y: m.y - h / 2 },
			{ x: m.x + w / 2, y: m.y - h / 2 },
			{ x: m.x + w / 2, y: m.y + h / 2 },
			{ x: m.x - w / 2, y: m.y + h / 2 }
		];
		return homography(q, target) ?? IDENTITY;
	}
	// Ellipse → circle: stretch the short axis and shrink the long one so the area stays.
	const { c: o, th, r1, r2 } = c;
	if (!(r1 > 0 && r2 > 0)) return IDENTITY;
	const k1 = Math.sqrt(r2 / r1);
	const k2 = Math.sqrt(r1 / r2);
	const cs = Math.cos(th);
	const sn = Math.sin(th);
	// R(th) · diag(k1, k2) · R(-th), around the center.
	const a = k1 * cs * cs + k2 * sn * sn;
	const b = (k1 - k2) * cs * sn;
	const d = k1 * sn * sn + k2 * cs * cs;
	return [a, b, o.x - a * o.x - b * o.y, b, d, o.y - b * o.x - d * o.y, 0, 0, 1];
}

/** Whether a quad is usable as a reference (convex, not degenerate). */
export function quadOk(pts: Vec[]) {
	if (pts.length !== 4) return false;
	const q = orderQuad(pts);
	let sign = 0;
	for (let i = 0; i < 4; i++) {
		const a = q[i];
		const b = q[(i + 1) % 4];
		const c = q[(i + 2) % 4];
		const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
		if (Math.abs(cross) < 1e-6) return false;
		if (sign && Math.sign(cross) !== sign) return false;
		sign = Math.sign(cross);
	}
	return true;
}

/**
 * Meters per corrected-plane unit implied by a reference of known size, or null.
 * Quad: the top edge (as ordered) is the true width. Ellipse: the circle's true diameter.
 */
export function referenceMpu(c: Correction | null, H: Mat3): number | null {
	if (!c?.real) return null;
	let planeLen: number;
	let realLen: number;
	if (c.kind === 'quad') {
		if (c.pts.length !== 4 || !(c.real.w > 0)) return null;
		const q = orderQuad(c.pts);
		const a = apply(H, q[0]);
		const b = apply(H, q[1]);
		if (!a || !b) return null;
		planeLen = dist(a, b);
		realLen = c.real.w * units[c.real.unit];
	} else {
		if (!(c.real.d > 0)) return null;
		const o = apply(H, c.c);
		const p = apply(H, ellipseHandles(c)[0]);
		if (!o || !p) return null;
		planeLen = 2 * dist(o, p);
		realLen = c.real.d * units[c.real.unit];
	}
	return planeLen > 0 ? realLen / planeLen : null;
}

// --- Units ------------------------------------------------------------------------------

export const units = {
	mm: 0.001,
	cm: 0.01,
	m: 1,
	km: 1000,
	in: 0.0254,
	ft: 0.3048,
	yd: 0.9144,
	mi: 1609.344
} as const;
export type Unit = keyof typeof units;
export const unitNames = Object.keys(units) as Unit[];

/** Rounds to about four significant digits, without trailing zeros. */
export function fmt(v: number, digits = 4) {
	if (!isFinite(v)) return '–';
	const a = Math.abs(v);
	const d = a >= 1000 ? 0 : Math.max(0, Math.min(6, digits - 1 - Math.floor(Math.log10(a || 1))));
	return v.toLocaleString('en-US', { maximumFractionDigits: d, useGrouping: a >= 10000 });
}
