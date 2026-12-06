import { apply, homography, type Vec } from './geometry';

/**
 * A made-up photo of a tiled terrace, taken at an angle: 40 cm tiles, some plant pots and a
 * round drain cover. Good for trying the correction (a tile is a square, the cover a circle),
 * the scale (a tile edge is 40 cm) and counting (the pots).
 */
export function terraceSvg() {
	const W = 1200;
	const Hh = 800;
	const tile = 40;
	const cols = 10;
	const rows = 9;
	// World (cm, y away from the camera) → image pixels.
	const world = [
		{ x: 0, y: rows * tile },
		{ x: cols * tile, y: rows * tile },
		{ x: cols * tile, y: 0 },
		{ x: 0, y: 0 }
	];
	const img = [
		{ x: 300, y: 250 },
		{ x: 980, y: 280 },
		{ x: 1190, y: 790 },
		{ x: 20, y: 760 }
	];
	const M = homography(world, img)!;
	const P = (x: number, y: number) => apply(M, { x, y })!;
	const pts = (ps: Vec[]) => ps.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
	const circle = (cx: number, cy: number, r: number, n = 64) =>
		Array.from({ length: n }, (_, i) => P(cx + Math.cos((i / n) * 2 * Math.PI) * r, cy + Math.sin((i / n) * 2 * Math.PI) * r));

	const out: string[] = [
		`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${Hh}" viewBox="0 0 ${W} ${Hh}">`,
		`<rect width="${W}" height="${Hh}" fill="#d6d3d1"/>`,
		// Wall and sky behind the terrace.
		`<rect width="${W}" height="300" fill="#e7e5e4"/>`,
		`<polygon points="0,0 ${W},0 ${W},120 0,170" fill="#bae6fd"/>`,
		`<polygon points="0,170 ${W},120 ${W},300 0,300" fill="#f5f5f4"/>`,
		`<polygon points="${pts([P(-60, rows * tile), P(cols * tile + 60, rows * tile), P(cols * tile + 60, rows * tile + 40), P(-60, rows * tile + 40)])}" fill="#a8a29e"/>`
	];
	const shades = ['#cbc5bd', '#c4bdb4', '#d1cbc3', '#c8c1b8'];
	for (let i = 0; i < cols; i++)
		for (let j = 0; j < rows; j++) {
			const g = 0.8;
			const q = [P(i * tile + g, j * tile + g), P((i + 1) * tile - g, j * tile + g), P((i + 1) * tile - g, (j + 1) * tile - g), P(i * tile + g, (j + 1) * tile - g)];
			out.push(`<polygon points="${pts(q)}" fill="${shades[(i * 7 + j * 3) % 4]}" stroke="#8f877e" stroke-width="1"/>`);
		}
	// Drain cover, 60 cm across.
	out.push(`<polygon points="${pts(circle(260, 140, 30))}" fill="#57534e" stroke="#292524" stroke-width="2"/>`);
	out.push(`<polygon points="${pts(circle(260, 140, 22))}" fill="none" stroke="#78716c" stroke-width="2"/>`);
	// Plant pots.
	const pots: [number, number, number][] = [
		[50, 50, 22],
		[130, 30, 16],
		[340, 60, 20],
		[90, 300, 26],
		[350, 320, 18],
		[180, 250, 14],
		[300, 230, 16]
	];
	for (const [x, y, r] of pots) {
		out.push(`<polygon points="${pts(circle(x, y, r))}" fill="#c2410c" stroke="#7c2d12" stroke-width="2"/>`);
		out.push(`<polygon points="${pts(circle(x, y, r * 0.78))}" fill="#3f2a1d"/>`);
		out.push(`<polygon points="${pts(circle(x + r * 0.1, y - r * 0.1, r * 0.5, 9))}" fill="#16a34a" opacity="0.9"/>`);
	}
	out.push('</svg>');
	return out.join('\n');
}
