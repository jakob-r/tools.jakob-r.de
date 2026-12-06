import { angleAt, apply, dist, fmt, units, type Correction, type Mat3, type Unit, type Vec } from './geometry';

/** All points are in pixels of the original image, whatever view is shown. */
export type Measure = {
	id: string;
	kind: 'distance' | 'angle';
	name: string;
	color: string;
	/** Distance: two ends. Angle: arm, vertex, arm. */
	pts: Vec[];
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
	groups: Group[];
	scale: ScaleRef | null;
	correction: Correction | null;
	/** Unit for showing lengths. */
	unit: Unit;
};

export const palette = ['#6366f1', '#f97316', '#0d9488', '#db2777', '#ca8a04', '#0284c7', '#16a34a', '#9333ea'];

export const emptyDoc = (): Doc => ({ measures: [], groups: [], scale: null, correction: null, unit: 'cm' });

/** Length in the corrected plane, in its (pixel-sized) units. */
export function planeLength(H: Mat3, a: Vec, b: Vec) {
	const p = apply(H, a);
	const q = apply(H, b);
	return p && q ? dist(p, q) : NaN;
}

/** Meters per corrected-plane unit, or null while there is no complete scale. */
export function metersPerUnit(doc: Doc, H: Mat3) {
	const s = doc.scale;
	if (!s || !s.length || s.pts.length < 2) return null;
	const l = planeLength(H, s.pts[0], s.pts[1]);
	return l > 0 ? (s.length * units[s.unit]) / l : null;
}

export function lengthText(planeLen: number, mpu: number | null, unit: Unit) {
	if (!isFinite(planeLen)) return '–';
	return mpu === null ? `${fmt(planeLen)} px` : `${fmt((planeLen * mpu) / units[unit])} ${unit}`;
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
	return lengthText(planeLength(H, m.pts[0], m.pts[1]), mpu, unit);
}

/** Tab-separated table of everything measured, for pasting into a spreadsheet. */
export function table(doc: Doc, H: Mat3) {
	const mpu = metersPerUnit(doc, H);
	const rows = [['Name', 'Type', 'Value', 'Unit']];
	for (const m of doc.measures) {
		if (m.kind === 'angle') rows.push([m.name, 'Angle', fmt(angleOf(H, m.pts), 4), '°']);
		else {
			const l = planeLength(H, m.pts[0], m.pts[1]);
			rows.push([m.name, 'Distance', mpu === null ? fmt(l) : fmt((l * mpu) / units[doc.unit]), mpu === null ? 'px' : doc.unit]);
		}
	}
	for (const g of doc.groups) rows.push([g.name, 'Count', String(g.pts.length), '']);
	return rows.map((r) => r.join('\t')).join('\n');
}
