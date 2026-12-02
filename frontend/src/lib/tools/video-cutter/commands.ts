/**
 * ffmpeg command lines as annotated parts, so the UI can explain every flag.
 * The same builders drive ffmpeg.wasm and the "equivalent command" shown for browser-encoder exports.
 */
import { flag } from './explain';
import type { Container, Encode, Transform, VCodec } from './profiles';
import type { Stream } from './probe';

export type Part = { args: string[]; explain: string };
export type Command = { parts: Part[]; /** output duration for progress */ duration: number };

export const argsOf = (c: Command) => c.parts.flatMap((p) => p.args);
const num = (n: number) => String(Math.round(n * 1000) / 1000);

/** ffmpeg.wasm has no AV1 encoder; it falls back to H.264 (or VP9 for WebM). */
export function ffmpegCodec(codec: VCodec, container: Container): VCodec {
	if (codec !== 'av1') return codec;
	return container === 'webm' ? 'vp9' : 'avc';
}

export type EncodeArgs = {
	input: string;
	output: string;
	enc: Encode;
	tf: Transform;
	trim: [number, number] | null;
	duration: number;
	fps: number;
	out: { w: number; h: number; scaled: boolean };
	videoKbps: number;
	hasAudio: boolean;
};

export function encodeCommand(o: EncodeArgs): Command {
	const { enc, tf } = o;
	const parts: Part[] = [];
	const start = o.trim?.[0] ?? 0;
	const len = o.trim ? o.trim[1] - o.trim[0] : o.duration;
	if (o.trim && start > 0) parts.push({ args: ['-ss', num(start)], explain: flag.ssInput });
	parts.push({ args: ['-i', o.input], explain: flag.input });
	if (o.trim && o.trim[1] < o.duration) parts.push({ args: ['-t', num(len)], explain: flag.t });
	parts.push({ args: ['-map', '0:v:0'], explain: flag.map });
	const audio = enc.audio !== 'none' && o.hasAudio;
	if (audio) parts.push({ args: ['-map', '0:a?'], explain: flag.map });

	const filters: string[] = [];
	const why: string[] = [];
	if (tf.rotate === 90) filters.push('transpose=1');
	if (tf.rotate === 270) filters.push('transpose=2');
	if (tf.rotate === 180) filters.push('transpose=1,transpose=1');
	if (tf.rotate) why.push(flag.transpose);
	if (tf.flip) filters.push('hflip'), why.push(flag.hflip);
	if (tf.crop) {
		const c = tf.crop;
		filters.push(`crop=${c.width}:${c.height}:${c.left}:${c.top}`);
		why.push(flag.cropFilter);
	}
	if (o.out.scaled || tf.crop) filters.push(`scale=${o.out.w}:${o.out.h}`), why.push(flag.scale);
	if (enc.fps && enc.fps < o.fps) filters.push(`fps=${enc.fps}`), why.push(flag.fpsFilter);
	if (filters.length) parts.push({ args: ['-vf', filters.join(',')], explain: [flag.vf, ...why].join(' ') });

	const codec = ffmpegCodec(enc.codec, enc.container);
	if (codec === 'avc') {
		parts.push({ args: ['-c:v', 'libx264'], explain: flag.libx264 });
		parts.push({ args: ['-preset', 'veryfast'], explain: flag.preset });
	} else if (codec === 'hevc') {
		parts.push({ args: ['-c:v', 'libx265'], explain: flag.libx265 });
		parts.push({ args: ['-preset', 'veryfast'], explain: flag.preset });
		if (enc.container === 'mp4' || enc.container === 'mov') parts.push({ args: ['-tag:v', 'hvc1'], explain: flag.hvc1 });
	} else {
		parts.push({ args: ['-c:v', 'libvpx-vp9'], explain: flag.libvpx });
		parts.push({ args: ['-deadline', 'realtime', '-cpu-used', '8'], explain: flag.vp9speed });
	}
	const k = Math.max(50, o.videoKbps);
	parts.push({ args: ['-b:v', `${k}k`], explain: flag.bv });
	if (enc.bitrateMode === 'constant' && codec !== 'vp9')
		parts.push({ args: ['-minrate', `${k}k`, '-maxrate', `${k}k`, '-bufsize', `${k}k`], explain: flag.maxrate });
	else parts.push({ args: ['-maxrate', `${Math.round(k * 1.5)}k`, '-bufsize', `${k * 2}k`], explain: flag.maxrate });
	const fps = enc.fps && enc.fps < o.fps ? enc.fps : o.fps;
	if (enc.keyframeInterval)
		parts.push({ args: ['-g', String(Math.max(1, Math.round(fps * enc.keyframeInterval)))], explain: flag.g });
	parts.push({ args: ['-pix_fmt', 'yuv420p'], explain: flag.pixfmt });

	if (!audio) parts.push({ args: ['-an'], explain: flag.an });
	else if (enc.audio === 'copy') parts.push({ args: ['-c:a', 'copy'], explain: flag.cacopy });
	else {
		parts.push(
			enc.audio === 'opus' || enc.container === 'webm'
				? { args: ['-c:a', 'libopus'], explain: flag.copus }
				: { args: ['-c:a', 'aac'], explain: flag.caac }
		);
		parts.push({ args: ['-b:a', `${enc.audioKbps}k`], explain: flag.ba });
		if (enc.channels) parts.push({ args: ['-ac', String(enc.channels)], explain: flag.ac });
	}
	parts.push({ args: ['-sn'], explain: flag.sn }, { args: ['-dn'], explain: flag.dn });
	if (enc.container === 'mp4' || enc.container === 'mov')
		parts.push({ args: ['-movflags', '+faststart'], explain: flag.faststart });
	parts.push({ args: [o.output], explain: flag.output });
	return { parts, duration: len };
}

// ---------- Lossless ----------

export type TrackChoice = { keep: boolean; default: boolean; forced: boolean; language: string; title: string };
export type Extra = { file: File; kind: 'audio' | 'subtitle' } & TrackChoice;

const TEXT_SUBS = ['subrip', 'srt', 'ass', 'ssa', 'webvtt', 'mov_text', 'text'];
const VIDEO_OK: Record<Container, string[] | null> = {
	mp4: ['h264', 'hevc', 'av1', 'vp9', 'mpeg4', 'mjpeg'],
	mov: ['h264', 'hevc', 'prores', 'mpeg4', 'mjpeg', 'dnxhd'],
	webm: ['vp8', 'vp9', 'av1'],
	mkv: null
};
const AUDIO_OK: Record<Container, string[] | null> = {
	mp4: ['aac', 'mp3', 'ac3', 'eac3', 'opus', 'flac', 'alac'],
	mov: ['aac', 'mp3', 'ac3', 'eac3', 'alac', 'pcm_s16le', 'pcm_s24le', 'pcm_s16be', 'pcm_s24be', 'pcm_f32le'],
	webm: ['opus', 'vorbis'],
	mkv: null
};

/** How a stream gets into the container: copied, converted (subtitles only), or not at all. */
export function streamFit(container: Container, type: Stream['type'], codec: string): 'copy' | 'mov_text' | 'webvtt' | 'srt' | null {
	if (type === 'video') return !VIDEO_OK[container] || VIDEO_OK[container]!.includes(codec) ? 'copy' : null;
	if (type === 'audio') return !AUDIO_OK[container] || AUDIO_OK[container]!.includes(codec) ? 'copy' : null;
	if (type === 'subtitle') {
		const text = TEXT_SUBS.includes(codec);
		if (container === 'mkv') return codec === 'mov_text' ? 'srt' : 'copy';
		if (!text) return null;
		if (container === 'webm') return codec === 'webvtt' ? 'copy' : 'webvtt';
		return codec === 'mov_text' ? 'copy' : 'mov_text';
	}
	return container === 'mkv' ? 'copy' : null;
}

/** Codec of an added file, guessed from its extension (ffprobe would need ffmpeg loaded first). */
export function extraCodec(file: File): string {
	const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
	const map: Record<string, string> = {
		srt: 'subrip', vtt: 'webvtt', ass: 'ass', ssa: 'ass',
		m4a: 'aac', aac: 'aac', mp3: 'mp3', opus: 'opus', ogg: 'vorbis', flac: 'flac', ac3: 'ac3', eac3: 'eac3', wav: 'pcm_s16le'
	};
	return map[ext] ?? ext;
}

export type LosslessArgs = {
	input: string;
	extras: string[];
	streams: (Stream & TrackChoice)[];
	extrasInfo: Extra[];
	segments: [number, number][];
	duration: number;
	container: Container;
	output: string;
	workDir: string;
};

export type LosslessPlan = { commands: Command[]; files: { path: string; content: string }[]; temp: string[] };

export function losslessCommands(o: LosslessArgs): LosslessPlan {
	const kept = o.streams.filter((s) => s.keep && streamFit(o.container, s.type, s.codec));
	const segs = o.segments.filter(([a, b]) => b - a > 0.01);
	const total = segs.reduce((s, [a, b]) => s + b - a, 0);
	const commands: Command[] = [];
	const files: { path: string; content: string }[] = [];
	const temp: string[] = [];

	const cut = (parts: Part[], [a, b]: [number, number]) => {
		// For video with B-frames ffmpeg seeks 3/23 s (≈0.13 s) before -ss, which would land on the
		// previous keyframe. Aiming just past the keyframe makes the copy start exactly at it.
		const ss = a > 0.001 ? a + Math.min(0.135, (b - a) / 2) : 0;
		if (ss) parts.push({ args: ['-ss', num(ss)], explain: flag.ssInput });
		// -t before -i limits how much of this input is read (after -i it would bind to the next input).
		if (b < o.duration - 0.001) parts.push({ args: ['-t', num(b - ss)], explain: flag.t });
		parts.push({ args: ['-i', o.input], explain: flag.input });
	};

	// Output stream list in -map order: kept source streams, then the extras.
	type Out = { choice: TrackChoice; type: Stream['type']; codec: string };
	const outs: Out[] = [];
	const finalParts: Part[] = [];
	let srcInput = 0;

	if (segs.length > 1) {
		const list: string[] = [];
		segs.forEach((seg, i) => {
			const parts: Part[] = [];
			cut(parts, seg);
			for (const s of kept) parts.push({ args: ['-map', `0:${s.index}`], explain: flag.map });
			parts.push({ args: ['-c', 'copy'], explain: flag.copy });
			parts.push({ args: ['-avoid_negative_ts', 'make_zero'], explain: flag.avoidNegTs });
			const path = `${o.workDir}/part${i}.mkv`;
			parts.push({ args: ['-f', 'matroska', path], explain: 'Each kept segment goes to a temporary Matroska file first.' });
			commands.push({ parts, duration: seg[1] - seg[0] });
			// An explicit duration: a copied subtitle cue can run past the cut and would push the next segment back.
			list.push(`file '${path}'`, `duration ${num(seg[1] - seg[0])}`);
			temp.push(path);
		});
		const listPath = `${o.workDir}/list.txt`;
		files.push({ path: listPath, content: list.join('\n') + '\n' });
		temp.push(listPath);
		finalParts.push({ args: ['-f', 'concat', '-safe', '0'], explain: `${flag.concat} ${flag.safe0}` });
		finalParts.push({ args: ['-i', listPath], explain: 'The list of segment files to join.' });
		kept.forEach((s, i) => {
			finalParts.push({ args: ['-map', `0:${i}`], explain: flag.map });
			outs.push({ choice: s, type: s.type, codec: s.codec });
		});
	} else {
		cut(finalParts, segs[0] ?? [0, o.duration]);
		for (const s of kept) {
			finalParts.push({ args: ['-map', `${srcInput}:${s.index}`], explain: flag.map });
			outs.push({ choice: s, type: s.type, codec: s.codec });
		}
	}

	const extras = o.extrasInfo.map((e, i) => ({ e, path: o.extras[i] })).filter(({ e }) => e.keep);
	extras.forEach(({ path }) => finalParts.splice(finalParts.findLastIndex((p) => p.args[0] === '-i') + 1, 0, { args: ['-i', path], explain: 'An added track file.' }));
	extras.forEach(({ e }, i) => {
		finalParts.push({ args: ['-map', `${i + 1}:${e.kind === 'audio' ? 'a' : 's'}:0`], explain: flag.map });
		outs.push({ choice: e, type: e.kind, codec: extraCodec(e.file) });
	});

	finalParts.push({ args: ['-c', 'copy'], explain: flag.copy });
	outs.forEach((s, i) => {
		const fit = streamFit(o.container, s.type, s.codec);
		if (fit && fit !== 'copy') finalParts.push({ args: [`-c:${i}`, fit], explain: fit === 'mov_text' ? flag.copySubsMovText : `Convert this text subtitle track to ${fit}, the text format ${o.container.toUpperCase()} supports.` });
		if (!fit && s.type === 'audio')
			finalParts.push(
				o.container === 'webm'
					? { args: [`-c:${i}`, 'libopus', `-b:${i}`, '160k'], explain: `${flag.copus} This added track's format does not fit WebM, so only it is re-encoded.` }
					: { args: [`-c:${i}`, 'aac', `-b:${i}`, '192k'], explain: `${flag.caac} This added track's format does not fit ${o.container.toUpperCase()}, so only it is re-encoded.` }
			);
	});
	outs.forEach((s, i) => {
		const d = [s.choice.default && 'default', s.choice.forced && 'forced'].filter(Boolean).join('+') || '0';
		if (s.type === 'audio' || s.type === 'subtitle')
			finalParts.push({ args: [`-disposition:${i}`, d], explain: flag.disposition });
		if (s.choice.language) finalParts.push({ args: [`-metadata:s:${i}`, `language=${s.choice.language}`], explain: flag.language });
		if (s.choice.title) finalParts.push({ args: [`-metadata:s:${i}`, `title=${s.choice.title}`], explain: flag.title });
	});
	if (segs.length <= 1) finalParts.push({ args: ['-avoid_negative_ts', 'make_zero'], explain: flag.avoidNegTs });
	if (o.container === 'mp4' || o.container === 'mov') finalParts.push({ args: ['-movflags', '+faststart'], explain: flag.faststart });
	finalParts.push({ args: [o.output], explain: flag.output });
	commands.push({ parts: finalParts, duration: total || o.duration });
	return { commands, files, temp };
}
