/** Shared job model: settings for the three modes and the math behind them. */

export type Mode = 'recode' | 'lossless' | 'lossy';
export type VCodec = 'avc' | 'hevc' | 'vp9' | 'av1';
export type Container = 'mp4' | 'webm' | 'mkv' | 'mov';
export type QualityLevel = 'very-low' | 'low' | 'medium' | 'high' | 'very-high';
export type Rotation = 0 | 90 | 180 | 270;

export type Encode = {
	/** Short side in pixels, or 0 for the original size. */
	profile: number;
	codec: VCodec;
	container: Container;
	rate: 'quality' | 'size' | 'bitrate';
	quality: QualityLevel;
	targetMB: number;
	bitrateKbps: number;
	bitrateMode: 'variable' | 'constant';
	/** 0 = original */
	fps: number;
	/** Seconds; 0 = let the encoder decide. */
	keyframeInterval: number;
	hw: 'no-preference' | 'prefer-hardware' | 'prefer-software';
	audio: 'copy' | 'aac' | 'opus' | 'none';
	audioKbps: number;
	/** 0 = original */
	channels: number;
};

export type Crop = { left: number; top: number; width: number; height: number };
export type Transform = { rotate: Rotation; flip: boolean; crop: Crop | null };

export const defaultEncode = (): Encode => ({
	profile: 1080,
	codec: 'avc',
	container: 'mp4',
	rate: 'quality',
	quality: 'high',
	targetMB: 25,
	bitrateKbps: 6000,
	bitrateMode: 'variable',
	fps: 0,
	keyframeInterval: 2,
	hw: 'no-preference',
	audio: 'aac',
	audioKbps: 128,
	channels: 0
});

export const profiles = [
	{ value: 0, label: 'Original' },
	{ value: 2160, label: '4K (2160p)' },
	{ value: 1440, label: '1440p' },
	{ value: 1080, label: '1080p' },
	{ value: 720, label: '720p' },
	{ value: 480, label: '480p' },
	{ value: 360, label: '360p' }
];

export const codecs: { value: VCodec; label: string }[] = [
	{ value: 'avc', label: 'H.264' },
	{ value: 'hevc', label: 'H.265 / HEVC' },
	{ value: 'vp9', label: 'VP9' },
	{ value: 'av1', label: 'AV1' }
];

export const containers: { value: Container; label: string; codecs: VCodec[]; audio: ('aac' | 'opus')[] }[] = [
	{ value: 'mp4', label: 'MP4', codecs: ['avc', 'hevc', 'vp9', 'av1'], audio: ['aac', 'opus'] },
	{ value: 'mov', label: 'MOV', codecs: ['avc', 'hevc'], audio: ['aac'] },
	{ value: 'mkv', label: 'MKV', codecs: ['avc', 'hevc', 'vp9', 'av1'], audio: ['aac', 'opus'] },
	{ value: 'webm', label: 'WebM', codecs: ['vp9', 'av1'], audio: ['opus'] }
];

/** Why this codec/audio/container combination can't be exported, or null. */
export function comboProblem(enc: Encode): string | null {
	const c = containers.find((x) => x.value === enc.container)!;
	const name = codecs.find((x) => x.value === enc.codec)!.label;
	if (!c.codecs.includes(enc.codec)) return `${c.label} can't hold ${name} video. Pick ${c.codecs.map((v) => codecs.find((x) => x.value === v)!.label).join(' or ')}.`;
	if ((enc.audio === 'aac' || enc.audio === 'opus') && !c.audio.includes(enc.audio))
		return `${c.label} can't hold ${enc.audio === 'aac' ? 'AAC' : 'Opus'} audio. Pick ${c.audio.map((a) => a.toUpperCase()).join(' or ')}.`;
	return null;
}

/** Round target sizes (MB) below the original file size. */
export function sizePresets(fileBytes: number) {
	const nice = [1, 2, 5, 8, 10, 16, 25, 50, 100, 250, 500, 1000, 2000, 4000, 8000];
	const below = nice.filter((mb) => mb * 1e6 < fileBytes * 0.9);
	return below.slice(-5);
}

export const qualities: { value: QualityLevel; label: string }[] = [
	{ value: 'very-low', label: 'Very low' },
	{ value: 'low', label: 'Low' },
	{ value: 'medium', label: 'Medium' },
	{ value: 'high', label: 'High' },
	{ value: 'very-high', label: 'Very high' }
];

export const mime: Record<Container, string> = {
	mp4: 'video/mp4',
	mov: 'video/quicktime',
	mkv: 'video/x-matroska',
	webm: 'video/webm'
};

/** H.264 bits per pixel per frame for each quality level; other codecs need less. */
const BPP: Record<QualityLevel, number> = {
	'very-low': 0.025,
	low: 0.045,
	medium: 0.07,
	high: 0.1,
	'very-high': 0.15
};
const CODEC_FACTOR: Record<VCodec, number> = { avc: 1, hevc: 0.65, vp9: 0.68, av1: 0.5 };

const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/** Frame size after rotation (in display orientation). */
export function rotatedSize(w: number, h: number, rotate: Rotation) {
	return rotate % 180 ? { w: h, h: w } : { w, h };
}

/** Output size: rotate → crop → scale the short side down to the profile, never up. */
export function outputSize(srcW: number, srcH: number, tf: Transform, profile: number) {
	const r = rotatedSize(srcW, srcH, tf.rotate);
	const cw = tf.crop ? tf.crop.width : r.w;
	const ch = tf.crop ? tf.crop.height : r.h;
	const short = Math.min(cw, ch);
	const s = profile && profile < short ? profile / short : 1;
	return { w: even(cw * s), h: even(ch * s), scaled: s < 1 };
}

export function audioKbpsTotal(enc: Encode, tracks: { bitrate: number | null; channels: number }[]) {
	if (enc.audio === 'none') return 0;
	return tracks.reduce((sum, t) => {
		if (enc.audio === 'copy') return sum + (t.bitrate ? t.bitrate / 1000 : 128);
		return sum + enc.audioKbps;
	}, 0);
}

/** Bitrates (kbit/s) for one export plus the size estimate in bytes. */
export function plannedBitrate(
	enc: Encode,
	o: { w: number; h: number; fps: number; duration: number; audioKbps: number }
) {
	const fps = enc.fps || o.fps || 30;
	let video: number;
	if (enc.rate === 'bitrate') video = enc.bitrateKbps;
	else if (enc.rate === 'size') {
		const total = ((enc.targetMB * 1e6 * 8) / Math.max(o.duration, 0.1) / 1000) * 0.98;
		video = total - o.audioKbps;
	} else {
		// Bitrate grows slower than pixel count; dampen the per-pixel budget for large frames.
		const px = o.w * o.h;
		const damp = Math.pow(px / (1920 * 1080), -0.15);
		video = (BPP[enc.quality] * CODEC_FACTOR[enc.codec] * damp * px * fps) / 1000;
	}
	video = Math.round(video);
	const bytes = ((video + o.audioKbps) * 1000 * o.duration) / 8 / 0.98;
	// Below ~0.01 bits per pixel per frame the picture falls apart.
	const minVideo = Math.round((0.012 * CODEC_FACTOR[enc.codec] * o.w * o.h * fps) / 1000);
	return { video, bytes, tooLow: video < minVideo, minVideo };
}

export function formatBytes(n: number) {
	if (!isFinite(n)) return '–';
	if (n < 1e3) return `${Math.round(n)} B`;
	if (n < 1e6) return `${(n / 1e3).toFixed(0)} kB`;
	if (n < 1e9) return `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB`;
	return `${(n / 1e9).toFixed(2)} GB`;
}

export function formatTime(t: number, frac = true) {
	if (!isFinite(t)) return '–';
	const h = Math.floor(t / 3600);
	const m = Math.floor((t % 3600) / 60);
	const s = t % 60;
	const ss = frac ? s.toFixed(2).padStart(5, '0') : String(Math.floor(s)).padStart(2, '0');
	return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

export function formatKbps(k: number) {
	return k >= 1000 ? `${(k / 1000).toFixed(k >= 10000 ? 0 : 1)} Mbit/s` : `${Math.round(k)} kbit/s`;
}
