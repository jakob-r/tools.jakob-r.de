export type Picture = {
	source: HTMLCanvasElement | ImageBitmap;
	/** Pixels; all annotations are stored in these coordinates. */
	width: number;
	height: number;
	name: string;
	/** PDF and TIFF: which page is shown (1-based) and how many there are. */
	page: number;
	pages: number;
	file: File;
};

export const ACCEPT =
	'image/*,.svg,.pdf,application/pdf,.tif,.tiff,image/tiff,.heic,.heif,.avif,.webp,.bmp,.ico,.gif';

const PDF_DPI = 200;
/** Longest side of a rasterized PDF page or SVG; larger canvases get slow and memory hungry. */
const MAX_SIDE = 6000;
/** Small SVGs are rasterized at least this large so they stay sharp when zoomed. */
const SVG_MIN_SIDE = 2400;

export async function importImage(file: File, page = 1): Promise<Picture> {
	const name = file.name || 'pasted image';
	if (file.type === 'application/pdf' || /\.pdf$/i.test(name)) return importPdf(file, name, page);
	if (file.type === 'image/tiff' || /\.tiff?$/i.test(name)) return importTiff(file, name, page);
	if (file.type === 'image/svg+xml' || /\.svg$/i.test(name)) return importSvg(file, name);
	try {
		// Follows EXIF orientation, so phone photos come out upright.
		const bmp = await createImageBitmap(file);
		return { source: bmp, width: bmp.width, height: bmp.height, name, page: 1, pages: 1, file };
	} catch {
		const heic = /\.hei[cf]$/i.test(name) || /hei[cf]/.test(file.type);
		throw new Error(
			heic
				? `This browser cannot open HEIC photos (${name}). Safari can; elsewhere, export it as JPG first.`
				: `${name} is not an image this browser can open.`
		);
	}
}

async function importSvg(file: File, name: string): Promise<Picture> {
	const url = URL.createObjectURL(file);
	try {
		const img = new Image();
		img.src = url;
		try {
			await img.decode();
		} catch {
			throw new Error(`${name} is not an SVG this browser can show.`);
		}
		// SVGs without width/height report 0 here; give them a usable size.
		const w0 = img.naturalWidth || 1000;
		const h0 = img.naturalHeight || Math.round(w0 * 0.75);
		const k = Math.min(MAX_SIDE / Math.max(w0, h0), Math.max(1, SVG_MIN_SIDE / Math.max(w0, h0)));
		return { source: toCanvas(img, Math.round(w0 * k), Math.round(h0 * k)), width: Math.round(w0 * k), height: Math.round(h0 * k), name, page: 1, pages: 1, file };
	} finally {
		URL.revokeObjectURL(url);
	}
}

function toCanvas(img: CanvasImageSource, w: number, h: number) {
	const c = document.createElement('canvas');
	c.width = w;
	c.height = h;
	c.getContext('2d')!.drawImage(img, 0, 0, w, h);
	return c;
}

async function importPdf(file: File, name: string, page: number): Promise<Picture> {
	// pdf.js is large, so it is only fetched when someone actually opens a PDF.
	const [pdfjs, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
	pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
	const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
	try {
		const doc = await task.promise;
		const n = Math.min(Math.max(1, page), doc.numPages);
		const p = await doc.getPage(n);
		const base = p.getViewport({ scale: 1 });
		const scale = Math.min(PDF_DPI / 72, MAX_SIDE / Math.max(base.width, base.height));
		const viewport = p.getViewport({ scale });
		const canvas = document.createElement('canvas');
		canvas.width = Math.round(viewport.width);
		canvas.height = Math.round(viewport.height);
		// Transparent PDF pages would otherwise show the checkerboard behind them.
		const ctx = canvas.getContext('2d')!;
		ctx.fillStyle = '#fff';
		ctx.fillRect(0, 0, canvas.width, canvas.height);
		await p.render({ canvas, viewport }).promise;
		return { source: canvas, width: canvas.width, height: canvas.height, name, page: n, pages: doc.numPages, file };
	} catch (e) {
		throw new Error(`Could not read ${name} as a PDF${e instanceof Error ? `: ${e.message}` : ''}.`);
	} finally {
		await task.destroy();
	}
}

type Ifd = { width: number; height: number; data: Uint8Array; [tag: string]: unknown };
type Utif = {
	decode(buf: ArrayBuffer): Ifd[];
	decodeImage(buf: ArrayBuffer, ifd: Ifd): void;
	toRGBA8(ifd: Ifd): Uint8Array;
};

async function importTiff(file: File, name: string, page: number): Promise<Picture> {
	const buf = await file.arrayBuffer();
	// Safari decodes TIFF itself; other browsers get the small UTIF decoder, loaded on demand.
	try {
		const bmp = await createImageBitmap(file);
		return { source: bmp, width: bmp.width, height: bmp.height, name, page: 1, pages: 1, file };
	} catch {
		/* fall through */
	}
	try {
		// UTIF expects pako for Deflate-compressed TIFFs; fflate's raw inflate does the same job.
		const { inflateSync } = await import('fflate');
		const g = globalThis as { pako?: unknown };
		g.pako ??= { inflateRaw: (d: Uint8Array) => inflateSync(d) };
		const UTIF = ((await import('utif2')) as unknown as { default: Utif }).default;
		// Only real images: thumbnails and masks are usually tiny sub-IFDs without a width.
		const ifds = UTIF.decode(buf).filter((d) => d['t256'] && d['t257']);
		if (!ifds.length) throw new Error('no image inside');
		const n = Math.min(Math.max(1, page), ifds.length);
		const ifd = ifds[n - 1];
		UTIF.decodeImage(buf, ifd);
		const rgba = UTIF.toRGBA8(ifd);
		const canvas = document.createElement('canvas');
		canvas.width = ifd.width;
		canvas.height = ifd.height;
		canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(rgba.subarray(0, ifd.width * ifd.height * 4)), ifd.width, ifd.height), 0, 0);
		return { source: canvas, width: ifd.width, height: ifd.height, name, page: n, pages: ifds.length, file };
	} catch (e) {
		throw new Error(`Could not read ${name} as a TIFF${e instanceof Error ? `: ${e.message}` : ''}.`);
	}
}
