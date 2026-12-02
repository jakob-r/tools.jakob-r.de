/** Runs an export with the browser encoder (mediabunny + WebCodecs) or ffmpeg.wasm and saves the result. */
import {
	ALL_FORMATS,
	BlobSource,
	BufferTarget,
	Conversion,
	ConversionCanceledError,
	Input,
	MkvOutputFormat,
	MovOutputFormat,
	Mp4OutputFormat,
	Output,
	Quality,
	StreamTarget,
	WebMOutputFormat,
	canEncodeAudio,
	canEncodeVideo
} from 'mediabunny';
import { argsOf, type Command } from './commands';
import { exec, getFFmpeg, mount, resetFFmpeg } from './ffmpeg';
import { mime, type Container, type Encode, type Transform, type VCodec } from './profiles';

export class Fallback extends Error {}
export class Canceled extends Error {
	constructor() {
		super('Canceled');
	}
}

type SaveFilePicker = (o: {
	suggestedName: string;
	types?: { description: string; accept: Record<string, string[]> }[];
}) => Promise<FileSystemFileHandle>;

export const canPickFile = () => typeof (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker === 'function';

/** Asks where to save (Chromium). Null when the API is missing; throws AbortError when the user cancels. */
export async function pickFile(name: string, container: Container): Promise<FileSystemFileHandle | null> {
	if (!canPickFile()) return null;
	const pick = (window as unknown as { showSaveFilePicker: SaveFilePicker }).showSaveFilePicker;
	return pick({
		suggestedName: name,
		types: [{ description: `${container.toUpperCase()} video`, accept: { [mime[container]]: [`.${container}`] } }]
	});
}

export type Result = { size: number; blob: Blob | null };
export type Progress = (p: number, label?: string) => void;

/** Can the browser encode this job? Null = yes, otherwise the reason it can't. */
export async function webCodecsSupport(o: {
	videoCanDecode: boolean;
	audioCanDecode: boolean;
	reader: string;
	codec: VCodec;
	w: number;
	h: number;
	kbps: number;
	audio: Encode['audio'];
}): Promise<string | null> {
	if (typeof VideoEncoder === 'undefined') return 'This browser has no WebCodecs video encoder.';
	if (o.reader !== 'mediabunny') return 'The browser encoder cannot read this container.';
	if (!o.videoCanDecode) return 'The browser cannot decode this video codec.';
	if (o.audio !== 'none' && !o.audioCanDecode && o.audio !== 'copy') return 'The browser cannot decode this audio codec.';
	if (!(await canEncodeVideo(o.codec, { width: o.w, height: o.h, bitrate: o.kbps * 1000 }).catch(() => false)))
		return `The browser cannot encode ${o.codec.toUpperCase()} at ${o.w}×${o.h}.`;
	if ((o.audio === 'aac' || o.audio === 'opus') && !(await canEncodeAudio(o.audio).catch(() => false)))
		return `The browser cannot encode ${o.audio.toUpperCase()} audio.`;
	return null;
}

const outputFormat = (c: Container, streaming: boolean) => {
	const fastStart = streaming ? false : ('in-memory' as const);
	if (c === 'mp4') return new Mp4OutputFormat({ fastStart });
	if (c === 'mov') return new MovOutputFormat({ fastStart });
	if (c === 'webm') return new WebMOutputFormat();
	return new MkvOutputFormat();
};

export async function runWebCodecs(o: {
	file: File;
	enc: Encode;
	tf: Transform;
	trim: [number, number] | null;
	out: { w: number; h: number };
	srcFps: number;
	videoKbps: number;
	handle: FileSystemFileHandle | null;
	onProgress: Progress;
	signal: AbortSignal;
}): Promise<Result> {
	const { enc, tf } = o;
	const input = new Input({ source: new BlobSource(o.file), formats: ALL_FORMATS });
	const writable = o.handle ? await o.handle.createWritable() : null;
	const target = writable ? new StreamTarget(writable, { chunked: true }) : new BufferTarget();
	const output = new Output({ format: outputFormat(enc.container, !!writable), target });
	try {
		const primary = await input.getPrimaryVideoTrack();
		const conv = await Conversion.init({
			input,
			output,
			showWarnings: false,
			trim: o.trim ? { start: o.trim[0], end: o.trim[1] } : undefined,
			video: (track) =>
				track.id !== primary?.id
					? { discard: true }
					: {
							codec: enc.codec,
							quality: new Quality({ bitrate: o.videoKbps * 1000, bitrateMode: enc.bitrateMode }),
							width: o.out.w,
							height: o.out.h,
							fit: 'fill',
							rotate: tf.rotate,
							flip: tf.flip,
							crop: tf.crop ?? undefined,
							frameRate: enc.fps && enc.fps < o.srcFps ? enc.fps : undefined,
							keyFrameInterval: enc.keyframeInterval || undefined,
							hardwareAcceleration: enc.hw,
							allowTransformationMetadata: false,
							forceTranscode: true
						},
			audio:
				enc.audio === 'none'
					? { discard: true }
					: enc.audio === 'copy'
						? {}
						: {
								codec: enc.audio,
								quality: new Quality({ bitrate: enc.audioKbps * 1000 }),
								numberOfChannels: enc.channels || undefined,
								forceTranscode: true
							}
		});
		const lost = conv.discardedTracks.filter(
			(d) => d.reason !== 'discarded_by_user' && (d.track.isVideoTrack() || d.track.isAudioTrack())
		);
		if (!conv.isValid || lost.length)
			throw new Fallback(
				`Browser encoder can't handle ${lost.map((d) => `the ${d.track.type} track (${d.reason.replaceAll('_', ' ')})`).join(', ') || 'this file'}.`
			);
		conv.onProgress = (p) => o.onProgress(p);
		const cancel = () => conv.cancel();
		o.signal.addEventListener('abort', cancel);
		try {
			await conv.execute();
		} catch (e) {
			if (e instanceof ConversionCanceledError) throw new Canceled();
			throw e;
		} finally {
			o.signal.removeEventListener('abort', cancel);
		}
		if (target instanceof BufferTarget) {
			const blob = new Blob([target.buffer!], { type: mime[enc.container] });
			return { size: blob.size, blob };
		}
		return { size: (await o.handle!.getFile()).size, blob: null };
	} catch (e) {
		await writable?.abort().catch(() => {});
		throw e;
	} finally {
		input.dispose();
	}
}

export async function runFFmpeg(o: {
	files: File[];
	build: (paths: string[], work: string) => { commands: Command[]; files?: { path: string; content: string }[]; temp?: string[] };
	outName: string;
	container: Container;
	handle: FileSystemFileHandle | null;
	onProgress: Progress;
	onLog: (line: string) => void;
	signal: AbortSignal;
}): Promise<Result> {
	const abort = () => resetFFmpeg();
	o.signal.addEventListener('abort', abort);
	try {
		o.onProgress(0, 'Loading ffmpeg.wasm…');
		const ff = await getFFmpeg();
		if (o.signal.aborted) throw new Canceled();
		const m = await mount(ff, o.files);
		const work = `/work${Date.now()}`;
		await ff.createDir(work);
		const outPath = `${work}/${o.outName}`;
		const plan = o.build(m.paths, work);
		const cleanup = [...(plan.temp ?? []), outPath];
		try {
			for (const f of plan.files ?? []) await ff.writeFile(f.path, f.content);
			const total = plan.commands.reduce((s, c) => s + c.duration, 0) || 1;
			let done = 0;
			for (const [i, cmd] of plan.commands.entries()) {
				const label = plan.commands.length > 1 ? `ffmpeg step ${i + 1}/${plan.commands.length}` : 'ffmpeg';
				o.onProgress(done / total, label);
				await exec(ff, argsOf(cmd).map((a) => (a === '{out}' ? outPath : a)), {
					duration: cmd.duration,
					onLog: o.onLog,
					onProgress: (p) => o.onProgress((done + p * cmd.duration) / total, label)
				});
				done += cmd.duration;
			}
			const data = (await ff.readFile(outPath)) as Uint8Array<ArrayBuffer>;
			if (o.handle) {
				const w = await o.handle.createWritable();
				await w.write(data);
				await w.close();
				return { size: data.byteLength, blob: null };
			}
			const blob = new Blob([data], { type: mime[o.container] });
			return { size: blob.size, blob };
		} finally {
			for (const p of cleanup) await ff.deleteFile(p).catch(() => {});
			await ff.deleteDir(work).catch(() => {});
			await m.unmount();
		}
	} catch (e) {
		if (o.signal.aborted) throw new Canceled();
		throw e;
	} finally {
		o.signal.removeEventListener('abort', abort);
	}
}

export function download(blob: Blob, name: string) {
	const url = URL.createObjectURL(blob);
	const a = document.createElement('a');
	a.href = url;
	a.download = name;
	a.click();
	setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
