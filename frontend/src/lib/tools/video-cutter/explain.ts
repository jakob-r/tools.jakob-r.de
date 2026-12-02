/** Plain-language explanations for every setting and ffmpeg flag the tool shows. */
export const explain = {
	mode: {
		recode: 'Re-encode the whole video to a resolution, codec and size. No editing.',
		lossless:
			'Remux: video, audio and subtitles are copied bit for bit into a new file. Nothing is re-encoded, so there is no quality loss and it is fast. The catch: a cut can only start at a keyframe.',
		lossy: 'Re-encode with edits: trim to the exact frame, crop, rotate, flip and resize. Every frame is decoded and encoded again.'
	},
	profile:
		'Output resolution. "1080p" means the shorter side is 1080 pixels (1920×1080 landscape, 1080×1920 portrait). The tool never scales up.',
	codec: {
		avc: 'H.264 (AVC): the most compatible codec. Plays on practically every device, browser and editor.',
		hevc: 'H.265 (HEVC): about 30–40 % smaller than H.264 at the same quality. Plays on Apple devices, modern TVs and phones; not in every browser.',
		vp9: "VP9: Google's open codec, similar efficiency to H.265. Plays in all major browsers; usually stored as WebM.",
		av1: 'AV1: the newest open codec, the smallest files. Plays on recent devices and browsers; encoding is slower.'
	} as Record<string, string>,
	container:
		'The file format that holds the tracks. MP4 plays nearly everywhere. MKV holds anything (many audio and subtitle tracks, fonts) but not every player opens it. WebM is the web’s open format (VP9/AV1 + Opus). MOV is Apple’s QuickTime format.',
	rate: {
		quality:
			'Picks a bitrate from resolution, frame rate and codec ("bits per pixel"). Higher quality means a larger file. The size shown is an estimate.',
		size: 'Computes the bitrate that makes the file about this big: size × 8 ÷ duration, minus the audio, with ~2 % reserved for the container. A single-pass encoder can miss by a few percent.',
		bitrate:
			'Bits per second the encoder may spend on the video. Doubling it roughly doubles the file size. 1080p H.264 looks good around 5–8 Mbit/s, 4K around 20–40 Mbit/s.'
	},
	bitrateMode:
		'Variable bitrate (VBR) spends more bits on complex scenes and fewer on static ones while averaging the target: better quality per byte. Constant bitrate (CBR) keeps the rate flat, mainly useful for live streaming.',
	keyframeInterval:
		'A keyframe (I-frame) is a full picture; the frames in between only store changes. More frequent keyframes make seeking and later lossless cuts more precise but cost a little size. 2 s is a good default. Auto lets the encoder decide: ffmpeg (x264/x265) puts keyframes at scene cuts and at least every 250 frames; the browser encoder can’t detect scenes and uses one every 2 s.',
	hwAccel:
		'Hardware encoders (the GPU or media engine) are much faster and save battery; software encoders are slower but can look slightly better at low bitrates. "Auto" lets the browser choose.',
	fps: 'Frames per second. Lowering it (e.g. 60 → 30) saves size and halves the encoding work; motion looks less smooth. Never raises the original rate in a useful way.',
	audio: {
		copy: 'Keep the original audio packets untouched when the container allows it (no quality loss); otherwise they are re-encoded.',
		aac: 'AAC: the standard audio codec in MP4. Plays everywhere. 128 kbit/s stereo is transparent for most content.',
		opus: 'Opus: the most efficient audio codec, sounds good at 96 kbit/s stereo. Standard in WebM; plays in browsers and modern players.',
		none: 'Remove all audio tracks.'
	} as Record<string, string>,
	audioBitrate: 'Bits per second for each audio track. Speech is fine at 64 kbit/s, music at 128–192 kbit/s.',
	channels: 'Downmix to stereo (2 channels) or mono (1). Surround sound (5.1) needs more bitrate; stereo is what headphones and phones play.',
	engine: {
		webcodecs:
			"Uses your browser's built-in encoder (WebCodecs), usually hardware-accelerated. Much faster than ffmpeg.wasm.",
		ffmpeg:
			'Uses ffmpeg compiled to WebAssembly, running single-threaded in your browser (~31 MB, loaded once). Works for almost any file, but re-encoding is slow.'
	},
	keyframes:
		'◆ marks a keyframe: a frame stored as a full picture. The frames after it only store changes, so lossless cuts can only start at a keyframe. Use ⇤ key / key ⇥ (or , and .) to jump between them.',
	keyframeCut:
		'Copied video can only start at a keyframe, because the frames after it are stored as changes to it. Segment starts snap to the keyframe ticks on the timeline; ends can be anywhere.',
	disposition: {
		default:
			'Default: the player picks this track automatically (per type). MP4 marks the first track of each type as default when none is.',
		forced: 'Forced: subtitles shown even when subtitles are turned off, e.g. for foreign-language dialogue.'
	},
	language: 'ISO 639-2 three-letter code such as eng, deu, fra, spa. Players use it to choose and label tracks.',
	movText:
		'MP4 stores text subtitles as "mov_text". SRT, ASS and WebVTT are converted to it: the text and timing stay, ASS styling is lost. Image subtitles (PGS, VobSub) cannot go into MP4; use MKV.',
	extras: 'Add an audio track (e.g. a dub or commentary) or a subtitle file (.srt, .vtt, .ass). They start at the beginning of the output.',
	crop: 'Cut away edges of the picture. Drag the frame in the preview or type pixel values. Sizes are rounded to even numbers, which most encoders require.',
	rotate: 'Turns every frame. Unlike the rotation flag phones store, this is baked into the pixels, so every player shows it upright.',
	memory:
		'ffmpeg.wasm keeps its output in browser memory, so its exports are limited to roughly 2 GB. The browser-encoder path can stream straight to disk where the browser supports it.'
};

/** Explanations for ffmpeg command-line flags, used by the command view. */
export const flag = {
	hideBanner: 'Do not print build information.',
	ssInput:
		'-ss before -i seeks in the input before reading. With stream copy the output starts at the keyframe at or before this time (the tool aims a few frames past the keyframe because ffmpeg backs off ~0.13 s for videos with B-frames); when re-encoding it is frame-accurate.',
	t: 'Duration to read from the input, in seconds.',
	input: 'The input file. It is mounted read-only inside the WebAssembly sandbox; nothing is copied or uploaded.',
	map: '-map chooses which input streams go into the output. Without it ffmpeg would pick just one video and one audio stream.',
	copy: '-c copy: copy every selected stream as-is (remux). No decoding, no encoding, no quality loss.',
	copySubsMovText: '-c:s mov_text converts text subtitles to the only text format MP4 supports.',
	avoidNegTs: 'Shifts timestamps so the output starts at zero. Avoids players showing a black first second after a keyframe cut.',
	concat: '-f concat reads a list of files and joins them back to back. Combined with -c copy nothing is re-encoded.',
	safe0: 'Allow any file names in the concat list.',
	disposition: 'Sets the default/forced flags that tell players which track to pick.',
	language: 'Stores the track language (ISO 639-2) as stream metadata.',
	title: 'Stores the track name as stream metadata.',
	faststart:
		'-movflags +faststart moves the MP4 index (the "moov atom") to the beginning, so playback can start before the whole file has loaded.',
	vf: '-vf is the video filter chain, applied left to right.',
	transpose: 'transpose rotates by 90°: 1 = clockwise, 2 = counter-clockwise. Two in a row rotate 180°.',
	hflip: 'hflip mirrors the picture horizontally.',
	cropFilter: 'crop=width:height:x:y keeps only that rectangle (x/y = top-left corner, in pixels).',
	scale: 'scale=width:height resizes the picture. Both sides are even, which 4:2:0 video requires.',
	fpsFilter: 'fps= changes the frame rate by dropping or duplicating frames.',
	libx264:
		'-c:v libx264: encode video with x264, the reference H.264 encoder.',
	libx265: '-c:v libx265: encode video with x265 (H.265/HEVC).',
	libvpx: '-c:v libvpx-vp9: encode video with libvpx (VP9).',
	preset:
		'-preset trades speed for efficiency. veryfast is ~5× faster than the default "medium" and only ~10–15 % larger at the same quality; a good fit for WebAssembly.',
	vp9speed:
		'-deadline realtime -cpu-used 8 is libvpx’s fastest mode. Slower settings compress better but would take very long in the browser.',
	bv: '-b:v sets the average video bitrate the encoder aims for.',
	maxrate:
		'-maxrate/-bufsize cap short-term peaks (here 1.5× the average over a 2× buffer) so the file stays near the target size and streams smoothly.',
	g: '-g is the keyframe interval in frames (GOP size: "group of pictures").',
	pixfmt:
		'-pix_fmt yuv420p: 8-bit color with 4:2:0 chroma subsampling (color at quarter resolution). The one pixel format every player supports.',
	hvc1: '-tag:v hvc1 labels HEVC so Apple devices (QuickTime, iOS, Safari) will play it.',
	caac: '-c:a aac: encode audio with ffmpeg’s AAC encoder.',
	copus: '-c:a libopus: encode audio as Opus.',
	cacopy: '-c:a copy: keep the original audio packets.',
	ba: '-b:a sets the audio bitrate per track.',
	ac: '-ac sets the number of audio channels (downmix).',
	an: '-an drops all audio.',
	sn: '-sn drops subtitles (re-encoding with edits would leave them out of sync).',
	dn: '-dn drops data streams (e.g. timecode or GPS tracks) that the output format may not accept.',
	output: 'The output file. Its extension picks the container format.'
};
