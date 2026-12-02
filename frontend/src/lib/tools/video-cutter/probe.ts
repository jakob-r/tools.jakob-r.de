/** Reads what is inside a file: mediabunny first (fast, pure TS), ffprobe for everything else. */
import { ALL_FORMATS, BlobSource, EncodedPacketSink, Input } from 'mediabunny';
import { getFFmpeg, mount, probe as ffprobe } from './ffmpeg';

export type VideoInfo = {
	codec: string;
	/** Display size (natural rotation applied). */
	width: number;
	height: number;
	fps: number;
	bitrate: number | null;
	canDecode: boolean;
};
export type AudioInfo = {
	codec: string;
	channels: number;
	sampleRate: number;
	bitrate: number | null;
	language: string;
	canDecode: boolean;
};
export type Probe = {
	/** Which reader understood the file. Without mediabunny only ffmpeg can process it. */
	reader: 'mediabunny' | 'ffprobe';
	format: string;
	duration: number;
	video: VideoInfo | null;
	audio: AudioInfo[];
};

export type StreamType = 'video' | 'audio' | 'subtitle' | 'attachment' | 'data';
export type Stream = {
	/** ffmpeg stream index in the input. */
	index: number;
	type: StreamType;
	codec: string;
	language: string;
	title: string;
	default: boolean;
	forced: boolean;
	detail: string;
};

export async function probeFile(file: File): Promise<Probe> {
	return (await probeMediabunny(file).catch(() => null)) ?? (await probeFFmpeg(file)).probe;
}

async function probeMediabunny(file: File): Promise<Probe | null> {
	const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
	try {
		if (!(await input.canRead())) return null;
		const format = (await input.getFormat()).name;
		const duration = await input.computeDuration();
		const v = await input.getPrimaryVideoTrack();
		let video: VideoInfo | null = null;
		if (v) {
			const stats = await v.computePacketStats(300);
			video = {
				codec: v.codec ?? (String(await v.getInternalCodecId()) || 'unknown'),
				width: await v.getDisplayWidth(),
				height: await v.getDisplayHeight(),
				fps: isFinite(stats.averagePacketRate) ? Math.round(stats.averagePacketRate * 1000) / 1000 : 30,
				bitrate: (await v.getBitrate()) ?? (isFinite(stats.averageBitrate) ? stats.averageBitrate : null),
				canDecode: await v.canDecode()
			};
		}
		const audio: AudioInfo[] = [];
		for (const a of await input.getAudioTracks()) {
			audio.push({
				codec: a.codec ?? 'unknown',
				channels: await a.getNumberOfChannels(),
				sampleRate: await a.getSampleRate(),
				bitrate: await a.getBitrate(),
				language: await a.getLanguageCode(),
				canDecode: await a.canDecode()
			});
		}
		if (!video && !audio.length) return null;
		return { reader: 'mediabunny', format, duration, video, audio };
	} finally {
		input.dispose();
	}
}

/** Keyframe timestamps (seconds) of the primary video track. */
export async function keyframes(file: File, reader: Probe['reader'], limit = 50000): Promise<number[]> {
	if (reader === 'mediabunny') {
		const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
		try {
			const v = await input.getPrimaryVideoTrack();
			if (!v) return [];
			const sink = new EncodedPacketSink(v);
			// ffmpeg's -ss counts from the file's start (earliest track), not from the video track's first packet.
			const first = await input.getFirstTimestamp();
			const out: number[] = [];
			let p = await sink.getFirstKeyPacket({ metadataOnly: true });
			while (p && out.length < limit) {
				out.push(Math.max(0, p.timestamp - first));
				p = await sink.getNextKeyPacket(p, { metadataOnly: true });
			}
			return out;
		} finally {
			input.dispose();
		}
	}
	const ff = await getFFmpeg();
	const m = await mount(ff, [file]);
	try {
		const csv = await ffprobe(ff, [
			'-v', 'error', '-select_streams', 'v:0',
			'-show_entries', 'packet=pts_time,flags', '-of', 'csv=p=0',
			m.paths[0]
		]);
		const start = await ffprobe(ff, ['-v', 'error', '-show_entries', 'format=start_time', '-of', 'csv=p=0', m.paths[0]]);
		const t0 = parseFloat(start) || 0;
		const out: number[] = [];
		for (const line of csv.split('\n')) {
			const [t, flags] = line.split(',');
			if (flags?.includes('K') && t !== 'N/A') out.push(+t - t0);
		}
		return out.sort((a, b) => a - b);
	} finally {
		await m.unmount();
	}
}

type FFStream = {
	index: number;
	codec_type: string;
	codec_name?: string;
	width?: number;
	height?: number;
	channels?: number;
	channel_layout?: string;
	sample_rate?: string;
	avg_frame_rate?: string;
	bit_rate?: string;
	tags?: Record<string, string>;
	disposition?: Record<string, number>;
	side_data_list?: { rotation?: number }[];
};

/** Full stream list via ffprobe (subtitles, attachments, data). Loads ffmpeg.wasm. */
export async function probeFFmpeg(file: File): Promise<{ probe: Probe; streams: Stream[] }> {
	const ff = await getFFmpeg();
	const m = await mount(ff, [file]);
	let json: { streams?: FFStream[]; format?: { duration?: string; format_name?: string } };
	try {
		json = JSON.parse(
			await ffprobe(ff, ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', m.paths[0]])
		);
	} finally {
		await m.unmount();
	}
	const raw = json.streams ?? [];
	if (!raw.length) throw new Error('No audio or video found in this file.');
	const streams: Stream[] = raw.map((s) => {
		const type: StreamType = (['video', 'audio', 'subtitle', 'attachment'] as const).includes(
			s.codec_type as 'video'
		)
			? (s.codec_type as StreamType)
			: 'data';
		const attachedPic = s.disposition?.attached_pic === 1;
		let detail = '';
		if (type === 'video') detail = attachedPic ? 'cover image' : `${s.width}×${s.height}, ${fpsOf(s.avg_frame_rate)} fps`;
		if (type === 'audio') detail = `${s.channel_layout ?? `${s.channels} ch`}, ${Math.round(+(s.sample_rate ?? 0) / 100) / 10} kHz`;
		if (type === 'attachment') detail = s.tags?.filename ?? '';
		return {
			index: s.index,
			type: attachedPic ? 'attachment' : type,
			codec: s.codec_name ?? 'unknown',
			language: s.tags?.language ?? '',
			title: s.tags?.title ?? '',
			default: s.disposition?.default === 1,
			forced: s.disposition?.forced === 1,
			detail
		};
	});
	const v = raw.find((s) => s.codec_type === 'video' && s.disposition?.attached_pic !== 1);
	const rot = Math.abs(v?.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? 0) % 180 === 90;
	const probe: Probe = {
		reader: 'ffprobe',
		format: json.format?.format_name ?? '',
		duration: +(json.format?.duration ?? 0),
		video: v
			? {
					codec: v.codec_name ?? 'unknown',
					width: (rot ? v.height : v.width) ?? 0,
					height: (rot ? v.width : v.height) ?? 0,
					fps: fpsOf(v.avg_frame_rate) || 30,
					bitrate: v.bit_rate ? +v.bit_rate : null,
					canDecode: false
				}
			: null,
		audio: raw
			.filter((s) => s.codec_type === 'audio')
			.map((s) => ({
				codec: s.codec_name ?? 'unknown',
				channels: s.channels ?? 2,
				sampleRate: +(s.sample_rate ?? 48000),
				bitrate: s.bit_rate ? +s.bit_rate : null,
				language: s.tags?.language ?? '',
				canDecode: false
			}))
	};
	return { probe, streams };
}

function fpsOf(r?: string) {
	if (!r) return 0;
	const [n, d] = r.split('/').map(Number);
	return d ? Math.round((n / d) * 1000) / 1000 : n || 0;
}
