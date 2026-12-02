/**
 * ffmpeg.wasm, loaded lazily from same-origin assets (never the default CDN).
 * Single-threaded core: GitHub Pages cannot send the COOP/COEP headers threads need.
 */
import { FFmpeg, FFFSType } from '@ffmpeg/ffmpeg';
import coreURL from '@ffmpeg/core?url';
import wasmURL from '@ffmpeg/core/wasm?url';

let instance: Promise<FFmpeg> | null = null;
let logListener: ((line: string) => void) | null = null;
/** Output time in seconds. The core reports it live; the log's `time=` lines only arrive at the end. */
let progressListener: ((seconds: number) => void) | null = null;

export function ffmpegLoaded() {
	return instance !== null;
}

export function getFFmpeg(): Promise<FFmpeg> {
	if (!instance) {
		const ff = new FFmpeg();
		ff.on('log', ({ message }) => logListener?.(message));
		ff.on('progress', ({ time }) => progressListener?.(time / 1e6));
		instance = ff.load({ coreURL, wasmURL }).then(
			() => ff,
			(e) => {
				instance = null;
				throw e;
			}
		);
	}
	return instance;
}

/** Kills a running job. The next call to getFFmpeg() starts a fresh instance. */
export async function resetFFmpeg() {
	const p = instance;
	instance = null;
	if (p) (await p.catch(() => null))?.terminate();
}

let mountCount = 0;

/** Mounts files read-only (WORKERFS: no copy into Wasm memory). Returns their paths and an unmount function. */
export async function mount(ff: FFmpeg, files: File[]) {
	const dirs: string[] = [];
	const paths: string[] = [];
	for (const file of files) {
		const dir = `/in${mountCount++}`;
		await ff.createDir(dir);
		await ff.mount(FFFSType.WORKERFS, { files: [file] }, dir);
		dirs.push(dir);
		paths.push(`${dir}/${file.name}`);
	}
	return {
		paths,
		async unmount() {
			for (const d of dirs) {
				await ff.unmount(d).catch(() => {});
				await ff.deleteDir(d).catch(() => {});
			}
		}
	};
}

export type RunOptions = {
	/** Expected output duration, for progress. */
	duration?: number;
	onProgress?: (p: number) => void;
	onLog?: (line: string) => void;
};

/** Runs one ffmpeg command. Throws with the tail of the log on a non-zero exit code. */
export async function exec(ff: FFmpeg, args: string[], o: RunOptions = {}) {
	const tail: string[] = [];
	logListener = (line) => {
		tail.push(line);
		if (tail.length > 30) tail.shift();
		o.onLog?.(line);
	};
	progressListener = (t) => {
		if (o.duration && o.onProgress) o.onProgress(Math.min(1, Math.max(0, t / o.duration)));
	};
	try {
		const code = await ff.exec(['-hide_banner', '-nostdin', '-y', ...args]);
		if (code !== 0) {
			const msg = tail.filter((l) => !/^\s*(frame|size)=/.test(l)).slice(-6).join('\n');
			throw new Error(`ffmpeg failed (exit code ${code}).\n${msg}`);
		}
	} finally {
		logListener = null;
		progressListener = null;
	}
}

/** Runs ffprobe and returns what it wrote to its output file. */
export async function probe(ff: FFmpeg, args: string[]) {
	const out = `/probe-${Date.now()}.txt`;
	const tail: string[] = [];
	logListener = (l) => tail.push(l);
	try {
		// ffprobe in ffmpeg.wasm returns -1 even when it succeeds, so the output file is the success signal.
		const code = await ff.ffprobe([...args, '-o', out]);
		const text = (await ff.readFile(out, 'utf8').catch(() => null)) as string | null;
		if (text === null) throw new Error(`ffprobe failed (exit code ${code}). ${tail.slice(-4).join('\n')}`);
		await ff.deleteFile(out).catch(() => {});
		return text;
	} finally {
		logListener = null;
	}
}
