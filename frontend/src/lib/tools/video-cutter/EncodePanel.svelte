<script lang="ts">
	import InfoHint from '#lib/core/InfoHint.svelte';
	import { explain } from './explain';
	import {
		codecs,
		containers,
		formatBytes,
		formatKbps,
		profiles,
		qualities,
		sizePresets,
		type Encode,
		type VCodec
	} from './profiles';

	let {
		enc = $bindable(),
		forceFFmpeg = $bindable(),
		srcShort,
		srcFps,
		hasAudio,
		support,
		out,
		plan,
		fileSize
	}: {
		enc: Encode;
		forceFFmpeg: boolean;
		/** Short side of the frame before scaling (after crop). */
		srcShort: number;
		srcFps: number;
		hasAudio: boolean;
		/** Browser encoder support per codec (null = still checking). */
		support: Partial<Record<VCodec, boolean>>;
		out: { w: number; h: number };
		plan: { video: number; bytes: number; tooLow: boolean; minVideo: number };
		fileSize: number;
	} = $props();

	const container = $derived(containers.find((c) => c.value === enc.container)!);
	const fpsOptions = $derived([24, 25, 30, 50, 60].filter((f) => f < srcFps - 0.5));

	// Container and codec can be picked in either order: combinations that don't fit stay selectable
	// (marked, and export is blocked with a hint) so switching one doesn't silently change the other.
	const presets = $derived(sizePresets(fileSize));
	const dim = 'text-slate-400';

	const label = 'flex items-center gap-1.5 text-mute';
	const input = 'rounded-md border border-line bg-white px-1.5 py-1 text-ink disabled:opacity-50';
</script>

<div class="flex flex-col gap-3 text-xs">
	<div class="grid grid-cols-2 gap-2">
		<label class="flex flex-col gap-1">
			<span class={label}>Container <InfoHint text={explain.container} /></span>
			<select class={input} bind:value={enc.container}>
				{#each containers as c (c.value)}
					{@const fits = c.codecs.includes(enc.codec)}
					<option value={c.value} class={fits ? '' : dim}>{c.label}{fits ? '' : ` (no ${codecs.find((x) => x.value === enc.codec)!.label})`}</option>
				{/each}
			</select>
		</label>
		<label class="flex flex-col gap-1">
			<span class={label}>Codec <InfoHint text={explain.codec[enc.codec]} /></span>
			<select class={input} bind:value={enc.codec}>
				{#each codecs as c (c.value)}
					{@const fits = container.codecs.includes(c.value)}
					<option value={c.value} class={fits ? '' : dim}>
						{c.label}{!fits
							? ` (not in ${container.label})`
							: support[c.value] === false
								? c.value === 'av1'
									? ' (not in this browser)'
									: ' (ffmpeg, slow)'
								: ''}
					</option>
				{/each}
			</select>
		</label>
		<label class="flex flex-col gap-1">
			<span class={label}>Resolution <InfoHint text={explain.profile} /></span>
			<select class={input} bind:value={enc.profile}>
				{#each profiles as p (p.value)}
					<option value={p.value} disabled={p.value > srcShort}>{p.label}{p.value > srcShort ? ' (would upscale)' : ''}</option>
				{/each}
			</select>
		</label>
		<div class="flex flex-col gap-1">
			<span class={label}>Output</span>
			<span class="py-1 font-medium tabular-nums">{out.w}×{out.h}</span>
		</div>
	</div>

	<div class="flex flex-col gap-2 rounded-lg border border-line p-2">
		<div class="flex items-center gap-1 rounded-md bg-slate-100 p-0.5">
			{#each [['quality', 'Quality'], ['size', 'Target size'], ['bitrate', 'Bitrate']] as [v, l] (v)}
				<button
					type="button"
					class="flex-1 rounded px-2 py-1 {enc.rate === v ? 'bg-white font-medium shadow-sm' : 'text-mute hover:text-ink'}"
					onclick={() => {
						enc.rate = v as Encode['rate'];
						// Start below the original: a target above it would only make the file bigger.
						if (v === 'size' && enc.targetMB * 1e6 >= fileSize * 0.9 && presets.length) enc.targetMB = presets.at(-1)!;
					}}>{l}</button
				>
			{/each}
			<InfoHint text={explain.rate[enc.rate]} />
		</div>
		{#if enc.rate === 'quality'}
			<div class="flex gap-1">
				{#each qualities as q (q.value)}
					<button
						type="button"
						class="flex-1 rounded-md border px-1 py-1 {enc.quality === q.value
							? 'border-accent bg-accent-soft text-accent'
							: 'border-line hover:border-accent'}"
						onclick={() => (enc.quality = q.value)}>{q.label}</button
					>
				{/each}
			</div>
		{:else if enc.rate === 'size'}
			<div class="flex items-center gap-1.5">
				<input type="number" min="1" step="1" class="{input} w-20 tabular-nums" bind:value={enc.targetMB} />
				<span class="text-mute">MB</span>
				{#each presets as mb (mb)}
					<button
						type="button"
						class="rounded-md border px-1.5 py-0.5 {enc.targetMB === mb ? 'border-accent text-accent' : 'border-line hover:border-accent'}"
						onclick={() => (enc.targetMB = mb)}>{mb}</button
					>
				{/each}
			</div>
		{:else}
			<div class="flex items-center gap-1.5">
				<input type="number" min="100" step="100" class="{input} w-24 tabular-nums" bind:value={enc.bitrateKbps} />
				<span class="text-mute">kbit/s</span>
			</div>
		{/if}
		<div class="flex flex-wrap gap-x-3 text-mute">
			<span>Video <b class="font-medium text-ink tabular-nums">{formatKbps(plan.video)}</b></span>
			<span>File <b class="font-medium text-ink tabular-nums">≈ {formatBytes(plan.bytes)}</b></span>
		</div>
		{#if plan.tooLow}
			<p class="rounded-md bg-amber-50 px-2 py-1 text-amber-800">
				{plan.video <= 0 ? 'The audio alone exceeds this size.' : 'Very low bitrate for this resolution: expect blocky video.'}
				Try a lower resolution{enc.audio !== 'none' ? ' or audio bitrate' : ''} (needs ≈ {formatKbps(plan.minVideo)} video).
			</p>
		{/if}
	</div>

	<div class="grid grid-cols-2 gap-2">
		<label class="flex flex-col gap-1">
			<span class={label}>Audio <InfoHint text={explain.audio[enc.audio]} /></span>
			<select class={input} bind:value={enc.audio} disabled={!hasAudio}>
				<option value="copy">Keep original</option>
				{#each ['aac', 'opus'] as const as a (a)}
					{@const fits = container.audio.includes(a)}
					<option value={a} class={fits ? '' : dim}>{a === 'aac' ? 'AAC' : 'Opus'}{fits ? '' : ` (not in ${container.label})`}</option>
				{/each}
				<option value="none">Remove</option>
			</select>
		</label>
		<label class="flex flex-col gap-1">
			<span class={label}>Audio bitrate <InfoHint text={explain.audioBitrate} /></span>
			<select class={input} bind:value={enc.audioKbps} disabled={!hasAudio || enc.audio === 'copy' || enc.audio === 'none'}>
				{#each [48, 64, 96, 128, 160, 192, 256, 320] as k (k)}<option value={k}>{k} kbit/s</option>{/each}
			</select>
		</label>
		<label class="flex flex-col gap-1">
			<span class={label}>Channels <InfoHint text={explain.channels} /></span>
			<select class={input} bind:value={enc.channels} disabled={!hasAudio || enc.audio === 'copy' || enc.audio === 'none'}>
				<option value={0}>Original</option>
				<option value={2}>Stereo</option>
				<option value={1}>Mono</option>
			</select>
		</label>
		<label class="flex flex-col gap-1">
			<span class={label}>Frame rate <InfoHint text={explain.fps} /></span>
			<select class={input} bind:value={enc.fps}>
				<option value={0}>Original ({Math.round(srcFps * 100) / 100})</option>
				{#each fpsOptions as f (f)}<option value={f}>{f} fps</option>{/each}
			</select>
		</label>
	</div>

	<details class="rounded-lg border border-line px-2 py-1.5">
		<summary class="cursor-pointer text-mute">Advanced</summary>
		<div class="mt-2 grid grid-cols-2 gap-2">
			<label class="flex flex-col gap-1">
				<span class={label}>Bitrate mode <InfoHint text={explain.bitrateMode} /></span>
				<select class={input} bind:value={enc.bitrateMode}>
					<option value="variable">Variable (VBR)</option>
					<option value="constant">Constant (CBR)</option>
				</select>
			</label>
			<label class="flex flex-col gap-1">
				<span class={label}>Keyframes <InfoHint text={explain.keyframeInterval} /></span>
				<select class={input} bind:value={enc.keyframeInterval}>
					<option value={0}>Auto (encoder decides)</option>
					{#each [0.5, 1, 2, 5, 10] as k (k)}<option value={k}>Every {k} s</option>{/each}
				</select>
			</label>
			<label class="flex flex-col gap-1">
				<span class={label}>Hardware <InfoHint text={explain.hwAccel} /></span>
				<select class={input} bind:value={enc.hw}>
					<option value="no-preference">Auto</option>
					<option value="prefer-hardware">Prefer hardware</option>
					<option value="prefer-software">Prefer software</option>
				</select>
			</label>
			<label class="flex flex-col gap-1">
				<span class={label}>Engine <InfoHint text="{explain.engine.webcodecs} {explain.engine.ffmpeg}" /></span>
				<select class={input} bind:value={forceFFmpeg}>
					<option value={false}>Auto</option>
					<option value={true}>ffmpeg.wasm</option>
				</select>
			</label>
		</div>
	</details>
</div>
