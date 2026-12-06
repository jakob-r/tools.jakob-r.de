import { apply, type Mat3, type Vec } from './geometry';
import type { Picture } from './importImage';
import type { Doc } from './model';
import { drawOverlay } from './render';
import type { Warped } from './warp';

export function download(blob: Blob, name: string) {
	const a = document.createElement('a');
	a.href = URL.createObjectURL(blob);
	a.download = name;
	a.click();
	setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** The image as shown (original or corrected) at its own resolution, with all annotations. */
export async function exportPng(
	picture: Picture,
	warped: Warped | null,
	doc: Doc,
	H: Mat3,
	mpu: number | null,
	names: boolean,
	name: string
) {
	const corrected = !!warped;
	const canvas = document.createElement('canvas');
	canvas.width = corrected ? warped.canvas.width : picture.width;
	canvas.height = corrected ? warped.canvas.height : picture.height;
	const ctx = canvas.getContext('2d')!;
	// Drawing units → export pixels.
	const k = corrected ? canvas.width / warped.w : 1;
	if (corrected) ctx.drawImage(warped.canvas, 0, 0);
	else ctx.drawImage(picture.source, 0, 0, picture.width, picture.height);
	ctx.setTransform(k, 0, 0, k, corrected ? -warped.x0 * k : 0, corrected ? -warped.y0 * k : 0);
	// Labels and lines scale with the image so they read the same on a phone photo and a scan.
	const px = Math.max(1, Math.max(canvas.width, canvas.height) / 1200) / k;
	drawOverlay(ctx, {
		doc,
		H,
		mpu,
		toDisp: corrected ? (p: Vec) => apply(H, p) : (p: Vec) => p,
		px,
		selected: null,
		editing: false,
		names
	});
	const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
	if (blob) download(blob, `${name}.png`);
}
