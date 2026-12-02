<script lang="ts">
	import InfoHint from '#lib/core/InfoHint.svelte';
	import CommandView from './CommandView.svelte';
	import { encodeCommand, ffmpegCodec, losslessCommands, type Extra, type TrackChoice } from './commands';
	import EncodePanel from './EncodePanel.svelte';
	import { explain } from './explain';
	import LosslessPanel from './LosslessPanel.svelte';
	import Preview from './Preview.svelte';
	import { keyframes as readKeyframes, probeFFmpeg, probeFile, type Probe, type Stream } from './probe';
	import {
		audioKbpsTotal,
		codecs,
		comboProblem,
		defaultEncode,
		formatBytes,
		formatKbps,
		formatTime,
		outputSize,
		plannedBitrate,
		rotatedSize,
		type Container,
		type Crop,
		type Mode,
		type Transform,
		type VCodec
	} from './profiles';
	import { Canceled, Fallback, download, pickFile, runFFmpeg, runWebCodecs, webCodecsSupport } from './run';
	import Timeline from './Timeline.svelte';
	import TransformPanel from './TransformPanel.svelte';

	let file = $state.raw<File | null>(null);
	let url = $state('');
	let info = $state.raw<Probe | null>(null);
	let loadError = $state('');
	let loadingFile = $state(false);
	let dragOver = $state(false);

	let mode = $state<Mode>('recode');
	let enc = $state(defaultEncode());
	let tf = $state<Transform>({ rotate: 0, flip: false, crop: null });
	let aspect = $state<number | null>(null);
	let segments = $state<[number, number][]>([]);
	let trim = $state<[number, number][]>([]);
	let selected = $state(0);
	let keys = $state.raw<number[] | null>(null);

	let streams = $state<(Stream & TrackChoice)[]>([]);
	let extras = $state<Extra[]>([]);
	let losslessContainer = $state<Container>('mkv');
	let streamsLoading = $state(false);
	let streamsError = $state('');
	let streamsFor: File | null = null;

	let forceFFmpeg = $state(false);
	let video = $state<HTMLVideoElement>();
	let time = $state(0);
	let paused = $state(true);

	let support = $state<Partial<Record<VCodec, boolean>>>({});
	let engineReason = $state<string | null>(null);

	let job = $state<{ progress: number; label: string; engine: 'webcodecs' | 'ffmpeg'; start: number } | null>(null);
	let controller: AbortController | null = null;
	let result = $state<{ size: number; blob: Blob | null; name: string; seconds: number } | null>(null);
	let jobError = $state('');
	let notice = $state('');
	let log = $state<string[]>([]);

	const duration = $derived(info?.duration ?? 0);
	const v = $derived(info?.video ?? null);
	const srcW = $derived(v?.width ?? 0);
	const srcH = $derived(v?.height ?? 0);
	const fps = $derived(v?.fps || 30);
	const activeTf = $derived<Transform>(mode === 'lossy' ? tf : { rotate: 0, flip: false, crop: null });
	const frame = $derived(rotatedSize(srcW, srcH, activeTf.rotate));
	const srcShort = $derived(Math.min(activeTf.crop?.width ?? frame.w, activeTf.crop?.height ?? frame.h));
	const out = $derived(outputSize(srcW, srcH, activeTf, enc.profile));
	const trimRange = $derived<[number, number] | null>(
		mode === 'lossy' && trim[0] && (trim[0][0] > 0.001 || trim[0][1] < duration - 0.001) ? trim[0] : null
	);
	const outDuration = $derived(trimRange ? trimRange[1] - trimRange[0] : duration);
	const audioKbps = $derived(info ? audioKbpsTotal(enc, info.audio) : 0);
	const plan = $derived(plannedBitrate(enc, { w: out.w, h: out.h, fps, duration: outDuration, audioKbps }));
	const problem = $derived(mode === 'lossless' ? null : comboProblem(enc));
	const keptDuration = $derived(segments.reduce((s, [a, b]) => s + b - a, 0));
	const engine = $derived<'webcodecs' | 'ffmpeg'>(
		mode === 'lossless' || forceFFmpeg || engineReason ? 'ffmpeg' : 'webcodecs'
	);
	const container = $derived(mode === 'lossless' ? losslessContainer : enc.container);
	const baseName = $derived(file?.name.replace(/\.[^.]+$/, '') ?? 'video');
	const outName = $derived(
		`${baseName}.${mode === 'lossless' ? 'cut' : mode === 'lossy' ? 'edited' : enc.profile ? `${enc.profile}p` : 'recoded'}.${container}`
	);

	// ---------- Loading ----------

	async function load(f: File | undefined) {
		if (!f || job) return;
		if (url) URL.revokeObjectURL(url);
		file = f;
		url = URL.createObjectURL(f);
		info = null;
		loadError = '';
		result = null;
		jobError = '';
		notice = '';
		keys = null;
		streams = [];
		extras = [];
		streamsFor = null;
		streamsError = '';
		tf = { rotate: 0, flip: false, crop: null };
		aspect = null;
		time = 0;
		loadingFile = true;
		try {
			const p = await probeFile(f);
			if (file !== f) return;
			if (!p.video) throw new Error('This file has no video track.');
			info = p;
			segments = [[0, p.duration]];
			trim = [[0, p.duration]];
			selected = 0;
			const short = Math.min(p.video.width, p.video.height);
			enc.profile = short >= 1080 ? 1080 : 0;
			const ext = f.name.split('.').pop()?.toLowerCase();
			losslessContainer = ext === 'mp4' || ext === 'm4v' ? 'mp4' : ext === 'mov' ? 'mov' : ext === 'webm' ? 'webm' : 'mkv';
			readKeyframes(f, p.reader)
				.then((k) => file === f && (keys = k))
				.catch(() => file === f && (keys = []));
		} catch (e) {
			if (file === f) loadError = e instanceof Error ? e.message : String(e);
		} finally {
			if (file === f) loadingFile = false;
		}
	}

	// The full stream list (subtitles, attachments) needs ffprobe, so it loads when the lossless tab opens.
	$effect(() => {
		if (mode !== 'lossless' || !file || !info || streamsFor === file) return;
		const f = file;
		streamsFor = f;
		streamsLoading = true;
		streamsError = '';
		probeFFmpeg(f)
			.then(({ streams: list }) => {
				if (file !== f) return;
				streams = list.map((s) => ({
					...s,
					keep: s.type !== 'data',
					default: s.default,
					forced: s.forced,
					language: s.language === 'und' ? '' : s.language,
					title: s.title
				}));
			})
			.catch((e) => file === f && (streamsError = e instanceof Error ? e.message : String(e)))
			.finally(() => file === f && (streamsLoading = false));
	});

	// Browser encoder support for the current settings.
	let supportToken = 0;
	$effect(() => {
		if (!info?.video) return;
		const token = ++supportToken;
		const o = {
			videoCanDecode: info.video.canDecode,
			audioCanDecode: info.audio.every((a) => a.canDecode),
			reader: info.reader,
			w: out.w,
			h: out.h,
			kbps: Math.max(100, plan.video),
			audio: enc.audio
		};
		const chosen = enc.codec;
		Promise.all(codecs.map(async (c) => [c.value, (await webCodecsSupport({ ...o, codec: c.value })) === null] as const)).then(
			async (list) => {
				if (token !== supportToken) return;
				support = Object.fromEntries(list);
				const reason = await webCodecsSupport({ ...o, codec: chosen });
				if (token === supportToken) engineReason = reason;
			}
		);
	});

	// ---------- Timeline actions ----------

	function snap(t: number) {
		if (!keys?.length) return t;
		let lo = 0;
		let hi = keys.length - 1;
		while (lo < hi) {
			const mid = (lo + hi) >> 1;
			if (keys[mid] < t) lo = mid + 1;
			else hi = mid;
		}
		const a = keys[Math.max(0, lo - 1)];
		const b = keys[lo];
		return Math.abs(a - t) <= Math.abs(b - t) ? a : b;
	}

	function seek(t: number) {
		const c = Math.min(Math.max(0, t), duration);
		time = c;
		if (video) video.currentTime = c;
	}

	const MIN = 0.05;
	const list = () => (mode === 'lossless' ? segments : trim);

	function setIn() {
		const segs = list();
		const i = Math.min(selected, segs.length - 1);
		const lo = i > 0 ? segs[i - 1][1] : 0;
		let a = Math.max(lo, mode === 'lossless' ? snap(time) : time);
		if (a > segs[i][1] - MIN) return;
		segs[i] = [a, segs[i][1]];
		if (mode === 'lossless') seek(a);
	}
	function setOut() {
		const segs = list();
		const i = Math.min(selected, segs.length - 1);
		const hi = i < segs.length - 1 ? segs[i + 1][0] : duration;
		const b = Math.min(hi, time);
		if (b < segs[i][0] + MIN) return;
		segs[i] = [segs[i][0], b];
	}
	function split() {
		const i = segments.findIndex(([a, b]) => time > a && time < b);
		if (i < 0) return;
		const [a, b] = segments[i];
		const k = snap(time);
		if (k <= a + MIN || k >= b - MIN) return;
		segments.splice(i, 1, [a, k], [k, b]);
		selected = i + 1;
		seek(k);
	}
	function removeSegment() {
		if (segments.length < 2) return;
		segments.splice(selected, 1);
		selected = Math.min(selected, segments.length - 1);
	}
	function resetSegments() {
		segments = [[0, duration]];
		trim = [[0, duration]];
		selected = 0;
	}
	function stepKeyframe(dir: 1 | -1) {
		if (!keys?.length) return;
		const t = dir > 0 ? keys.find((k) => k > time + 0.01) : keys.findLast((k) => k < time - 0.01);
		if (t !== undefined) seek(t);
	}
	function togglePlay() {
		if (!video) return;
		if (video.paused) video.play().catch(() => {});
		else video.pause();
	}

	function onkey(e: KeyboardEvent) {
		if (!info || e.metaKey || e.ctrlKey || e.altKey) return;
		const t = e.target as HTMLElement | null;
		if (t?.closest?.('input, select, textarea, [contenteditable]')) return;
		const k = e.key;
		if (k === ' ') togglePlay();
		else if (k === 'ArrowLeft' || k === 'ArrowRight') {
			video?.pause();
			seek(time + (k === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 1 : 1 / fps));
		} else if (k === ',' || k === '.') stepKeyframe(k === ',' ? -1 : 1);
		else if (mode !== 'recode' && (k === 'i' || k === 'I')) setIn();
		else if (mode !== 'recode' && (k === 'o' || k === 'O')) setOut();
		else if (mode === 'lossless' && (k === 's' || k === 'S')) split();
		else if (mode === 'lossless' && (k === 'Delete' || k === 'Backspace')) removeSegment();
		else return;
		e.preventDefault();
	}

	function onCrop(c: Crop) {
		const even = (n: number) => Math.round(n / 2) * 2;
		const width = Math.max(16, even(c.width));
		const height = Math.max(16, even(c.height));
		tf.crop = {
			left: Math.min(Math.max(0, even(c.left)), frame.w - width),
			top: Math.min(Math.max(0, even(c.top)), frame.h - height),
			width,
			height
		};
	}

	// ---------- Commands & export ----------

	const encodeArgs = (input: string) => ({
		input,
		output: '{out}',
		enc,
		tf: activeTf,
		trim: trimRange,
		duration,
		fps,
		out,
		videoKbps: plan.video,
		hasAudio: !!info?.audio.length
	});
	const losslessArgs = (input: string, extraPaths: string[], workDir: string) => ({
		input,
		extras: extraPaths,
		streams,
		extrasInfo: extras,
		segments,
		duration,
		container: losslessContainer,
		output: '{out}',
		workDir
	});

	const shownCommands = $derived.by(() => {
		if (!info) return [];
		if (mode === 'lossless') {
			if (!streams.length) return [];
			return losslessCommands(losslessArgs('{in}', extras.map((_, i) => `{x${i}}`), '{work}')).commands;
		}
		return [encodeCommand(encodeArgs('{in}'))];
	});
	const names = $derived<Record<string, string>>({
		'{in}': file?.name ?? '',
		'{out}': outName,
		'{work}/': '',
		...Object.fromEntries(extras.map((e, i) => [`{x${i}}`, e.file.name]))
	});

	const canExport = $derived(
		!!info &&
			!job &&
			(mode !== 'lossless' ||
				(!streamsLoading && !streamsError && streams.length > 0 && segments.length > 0 && (streams.some((s) => s.keep) || extras.some((e) => e.keep)))) &&
			(mode === 'lossless' || (plan.video > 0 && !problem))
	);

	async function exportVideo() {
		if (!file || !info || !canExport) return;
		result = null;
		jobError = '';
		notice = '';
		log = [];
		const name = outName;
		let handle: FileSystemFileHandle | null = null;
		try {
			handle = await pickFile(name, container);
		} catch (e) {
			if ((e as DOMException)?.name === 'AbortError') return;
		}
		video?.pause();
		controller = new AbortController();
		const signal = controller.signal;
		const start = performance.now();
		job = { progress: 0, label: 'Starting…', engine, start };
		const onProgress = (p: number, label?: string) => {
			if (job) job = { ...job, progress: p, label: label ?? job.label };
		};
		const onLog = (line: string) => {
			log.push(line);
			if (log.length > 400) log.splice(0, log.length - 400);
		};
		try {
			let res;
			if (mode === 'lossless') {
				const files = [file, ...extras.map((e) => e.file)];
				res = await runFFmpeg({
					files,
					build: (paths, work) => losslessCommands(losslessArgs(paths[0], paths.slice(1), work)),
					outName: `out.${losslessContainer}`,
					container: losslessContainer,
					handle,
					onProgress,
					onLog,
					signal
				});
			} else {
				let useFF = engine === 'ffmpeg';
				if (!useFF) {
					try {
						job = { ...job, label: 'Browser encoder' };
						res = await runWebCodecs({
							file,
							enc: $state.snapshot(enc),
							tf: $state.snapshot(activeTf),
							trim: trimRange,
							out,
							srcFps: fps,
							videoKbps: plan.video,
							handle,
							onProgress,
							signal
						});
					} catch (e) {
						if (!(e instanceof Fallback)) throw e;
						notice = `${e.message} Using ffmpeg.wasm instead.`;
						useFF = true;
						job = { ...job, engine: 'ffmpeg' };
					}
				}
				if (useFF) {
					const args = encodeArgs('');
					res = await runFFmpeg({
						files: [file],
						build: (paths) => ({ commands: [encodeCommand({ ...args, input: paths[0] })] }),
						outName: `out.${enc.container}`,
						container: enc.container,
						handle,
						onProgress,
						onLog,
						signal
					});
				}
			}
			if (res) {
				result = { ...res, name, seconds: (performance.now() - start) / 1000 };
				if (res.blob) download(res.blob, name);
			}
		} catch (e) {
			if (!(e instanceof Canceled) && !signal.aborted) jobError = e instanceof Error ? e.message : String(e);
		} finally {
			job = null;
			controller = null;
		}
	}

	const elapsed = $derived(job ? (performance.now() - job.start) / 1000 : 0);
	let now = $state(0);
	$effect(() => {
		if (!job) return;
		const id = setInterval(() => (now = performance.now()), 500);
		return () => clearInterval(id);
	});
	const eta = $derived.by(() => {
		void now;
		if (!job || job.progress < 0.02) return '';
		const spent = (performance.now() - job.start) / 1000;
		return formatTime((spent / job.progress) * (1 - job.progress), false);
	});

	const modes: { value: Mode; label: string }[] = [
		{ value: 'recode', label: 'Recode' },
		{ value: 'lossless', label: 'Lossless edit' },
		{ value: 'lossy', label: 'Lossy edit' }
	];
	const btn = 'rounded-md border border-line bg-white px-2 py-1 hover:border-accent hover:text-accent disabled:opacity-40 disabled:hover:border-line disabled:hover:text-ink';
</script>

<svelte:window onkeydown={onkey} />

<div
	class="relative flex h-full flex-col"
	role="region"
	aria-label="Video Cutter"
	ondragover={(e) => {
		e.preventDefault();
		dragOver = true;
	}}
	ondragleave={(e) => e.currentTarget === e.target && (dragOver = false)}
	ondrop={(e) => {
		e.preventDefault();
		dragOver = false;
		load(e.dataTransfer?.files[0]);
	}}
>
	<div class="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-line bg-white px-4 py-2 text-sm">
		<h1 class="font-semibold whitespace-nowrap">Video Cutter</h1>
		<label class="cursor-pointer rounded-md border border-line px-2.5 py-1 text-xs whitespace-nowrap hover:border-accent hover:text-accent">
			Open video…
			<input type="file" accept="video/*,.mkv,.mov,.mp4,.webm,.avi,.ts,.m2ts,.flv" class="hidden" onchange={(e) => load(e.currentTarget.files?.[0])} />
		</label>
		{#if file}
			<span class="max-w-56 truncate text-xs font-medium" title={file.name}>{file.name}</span>
			{#if info}
				<span class="text-xs text-mute tabular-nums">
					{info.video?.codec} · {srcW}×{srcH} · {Math.round(fps * 100) / 100} fps · {formatTime(duration, false)} ·
					{formatBytes(file.size)}{info.audio.length ? ` · ${info.audio.length} audio` : ''}{info.video?.bitrate
						? ` · ${formatKbps(info.video.bitrate / 1000)}`
						: ''}
				</span>
			{/if}
		{/if}
		{#if info}
			<div class="ml-auto flex items-center gap-1 rounded-lg bg-slate-100 p-0.5 text-xs">
				{#each modes as m (m.value)}
					<button
						type="button"
						disabled={!!job}
						class="rounded-md px-3 py-1 {mode === m.value ? 'bg-white font-medium text-accent shadow-sm' : 'text-mute hover:text-ink'}"
						onclick={() => (mode = m.value)}>{m.label}</button
					>
				{/each}
				<span class="px-1"><InfoHint text={explain.mode[mode]} /></span>
			</div>
		{/if}
	</div>

	{#if loadError}
		<div class="border-b border-red-200 bg-red-50 px-4 py-1.5 text-xs text-red-700">{loadError}</div>
	{/if}

	{#if !file || (!info && !loadingFile)}
		<div class="grid flex-1 place-items-center p-6">
			<label class="flex w-full max-w-lg cursor-pointer flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-slate-300 bg-white px-8 py-14 text-center hover:border-accent">
				<span class="text-4xl">🎬</span>
				<span class="font-medium">Drop a video here or click to open one</span>
				<span class="text-sm text-mute">Recode, cut losslessly, crop and rotate. The file is processed in your browser and never uploaded.</span>
				<input type="file" accept="video/*,.mkv,.mov,.mp4,.webm,.avi,.ts,.m2ts,.flv" class="hidden" onchange={(e) => load(e.currentTarget.files?.[0])} />
			</label>
		</div>
	{:else if !info}
		<div class="grid flex-1 place-items-center text-sm text-mute">Reading {file.name}…</div>
	{:else}
		<div class="flex min-h-0 flex-1">
			<div class="flex min-w-0 flex-1 flex-col">
				<div class="min-h-0 flex-1 bg-slate-900 p-3">
					<Preview
						{url}
						w={srcW}
						h={srcH}
						tf={activeTf}
						cropping={mode === 'lossy' && !!tf.crop}
						{aspect}
						oncrop={onCrop}
						bind:video
						bind:time
						bind:paused
					/>
				</div>
				<div class="flex shrink-0 flex-wrap items-center gap-1.5 border-t border-line bg-white px-3 pt-2 text-xs">
					<button type="button" class="{btn} w-[4.5rem] whitespace-nowrap" onclick={togglePlay}>{paused ? '▶ Play' : '❚❚ Pause'}</button>
					<button type="button" class={btn} title="Previous frame (←)" onclick={() => seek(time - 1 / fps)}>‹</button>
					<button type="button" class={btn} title="Next frame (→)" onclick={() => seek(time + 1 / fps)}>›</button>
					<button type="button" class={btn} title="Previous keyframe (,)" disabled={!keys?.length} onclick={() => stepKeyframe(-1)}>⇤ key</button>
					<button type="button" class={btn} title="Next keyframe (.)" disabled={!keys?.length} onclick={() => stepKeyframe(1)}>key ⇥</button>
					<span class="mx-1 font-medium tabular-nums">{formatTime(time)} / {formatTime(duration)}</span>
					{#if mode !== 'recode'}
						<span class="mx-1 h-4 border-l border-line"></span>
						<button type="button" class={btn} onclick={setIn}>[ Start (I)</button>
						<button type="button" class={btn} onclick={setOut}>End (O) ]</button>
						{#if mode === 'lossless'}
							<button type="button" class={btn} onclick={split}>✂ Split (S)</button>
							<button type="button" class={btn} disabled={segments.length < 2} onclick={removeSegment}>Remove segment (Del)</button>
						{/if}
						<button type="button" class={btn} onclick={resetSegments}>Reset</button>
						<span class="ml-auto flex items-center gap-1.5 text-mute">
							{#if mode === 'lossless'}
								{segments.length} segment{segments.length > 1 ? 's' : ''} · {formatTime(keptDuration)}
								<InfoHint text={explain.keyframeCut} />
							{:else}
								Trim {formatTime(outDuration)}
							{/if}
						</span>
					{/if}
				</div>
				<div class="shrink-0 bg-white px-3 pt-1 pb-3">
					{#if mode === 'lossless'}
						<Timeline {duration} {time} keyframes={keys} bind:segments bind:selected editable snap={snap} onseek={seek} />
					{:else}
						<Timeline {duration} {time} keyframes={keys} bind:segments={trim} bind:selected editable={mode === 'lossy'} snap={null} onseek={seek} />
					{/if}
				</div>
			</div>

			<aside class="flex w-[420px] shrink-0 flex-col border-l border-line bg-white">
				<div class="flex min-h-0 flex-1 flex-col gap-4 overflow-auto p-3">
					{#if mode === 'lossy'}
						<section>
							<h2 class="mb-2 text-xs font-semibold tracking-wide text-mute uppercase">Edit</h2>
							<TransformPanel bind:tf bind:aspect w={srcW} h={srcH} />
						</section>
					{/if}
					{#if mode === 'lossless'}
						<LosslessPanel bind:streams bind:extras bind:container={losslessContainer} loading={streamsLoading} error={streamsError} />
					{:else}
						<section>
							<h2 class="mb-2 text-xs font-semibold tracking-wide text-mute uppercase">Encode</h2>
							<EncodePanel bind:enc bind:forceFFmpeg {srcShort} srcFps={fps} hasAudio={!!info.audio.length} {support} {out} {plan} fileSize={file.size} />
						</section>
					{/if}
					{#if shownCommands.length}
						<details class="text-xs">
							<summary class="cursor-pointer text-mute">ffmpeg command</summary>
							<div class="mt-2">
								<CommandView
									commands={shownCommands}
									{names}
									note={mode !== 'lossless' && engine === 'webcodecs'
										? 'This export runs on your browser’s encoder. The equivalent ffmpeg command:'
										: undefined}
								/>
							</div>
						</details>
					{/if}
				</div>

				<div class="flex shrink-0 flex-col gap-2 border-t border-line bg-slate-50 p-3 text-xs">
					<div class="flex items-center gap-1.5 text-mute">
						{#if engine === 'webcodecs'}
							⚡ Browser encoder <InfoHint text={explain.engine.webcodecs} />
						{:else}
							🐢 ffmpeg.wasm <InfoHint text={`${explain.engine.ffmpeg} ${explain.memory}`} />
							{#if mode !== 'lossless' && !forceFFmpeg && engineReason}<span class="truncate" title={engineReason}>· {engineReason}</span>{/if}
						{/if}
						<span class="ml-auto tabular-nums">
							{#if mode === 'lossless'}≈ {formatBytes(file.size * (keptDuration / Math.max(duration, 0.001)))}{:else}≈ {formatBytes(plan.bytes)}{/if}
						</span>
					</div>
					{#if mode !== 'lossless' && engine === 'ffmpeg' && enc.codec !== ffmpegCodec(enc.codec, enc.container)}
						<p class="text-amber-700">ffmpeg.wasm has no AV1 encoder; this export uses {ffmpegCodec(enc.codec, enc.container) === 'vp9' ? 'VP9' : 'H.264'}.</p>
					{/if}
					{#if problem}<p class="text-red-700">{problem}</p>{/if}
					{#if mode === 'recode' && plan.bytes > file.size * 1.05}
						<p class="text-amber-700">Larger than the original ({formatBytes(file.size)}). Lower the quality or resolution, or set a target size.</p>
					{/if}
					{#if engine === 'ffmpeg' && file.size > 1.5e9}
						<p class="text-amber-700">{explain.memory}</p>
					{/if}

					{#if job}
						<div class="flex items-center gap-2">
							<div class="h-2 flex-1 overflow-hidden rounded-full bg-slate-200">
								<div class="h-full bg-accent transition-[width]" style:width="{Math.round(job.progress * 100)}%"></div>
							</div>
							<span class="w-10 text-right tabular-nums">{Math.round(job.progress * 100)} %</span>
							<button type="button" class={btn} onclick={() => controller?.abort()}>Cancel</button>
						</div>
						<div class="flex text-mute">
							<span>{job.label}</span>
							<span class="ml-auto tabular-nums">{eta ? `about ${eta} left` : ''}</span>
						</div>
					{:else}
						<button
							type="button"
							class="rounded-md bg-accent px-3 py-2 text-sm font-medium text-white hover:bg-indigo-600 disabled:opacity-40"
							disabled={!canExport}
							onclick={exportVideo}>Export {outName.split('.').pop()?.toUpperCase()}</button
						>
					{/if}
					{#if notice}<p class="text-amber-700">{notice}</p>{/if}
					{#if result}
						<p class="text-teal-700">
							✓ {result.name}: {formatBytes(result.size)}
							({result.size <= file.size ? '−' : '+'}{Math.abs(Math.round((1 - result.size / file.size) * 100))} %) in {formatTime(result.seconds, false)}
							{#if result.blob}
								· <button type="button" class="underline" onclick={() => download(result!.blob!, result!.name)}>Download again</button>
							{/if}
						</p>
					{/if}
					{#if jobError}<pre class="max-h-32 overflow-auto rounded-md bg-red-50 p-2 whitespace-pre-wrap text-red-700">{jobError}</pre>{/if}
					{#if log.length}
						<details>
							<summary class="cursor-pointer text-mute">ffmpeg log</summary>
							<pre class="mt-1 max-h-40 overflow-auto rounded-md bg-slate-900 p-2 text-[10px] text-slate-200">{log.join('\n')}</pre>
						</details>
					{/if}
				</div>
			</aside>
		</div>
	{/if}

	{#if dragOver}
		<div class="pointer-events-none absolute inset-2 grid place-items-center rounded-2xl border-2 border-dashed border-accent bg-accent-soft/80 text-lg font-medium text-accent">
			Drop to open
		</div>
	{/if}
</div>
