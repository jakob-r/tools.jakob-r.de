<script lang="ts">
	import InfoHint from '#lib/core/InfoHint.svelte';
	import { extraCodec, streamFit, type Extra, type TrackChoice } from './commands';
	import { explain } from './explain';
	import type { Container } from './profiles';
	import type { Stream } from './probe';

	let {
		streams = $bindable(),
		extras = $bindable(),
		container = $bindable(),
		loading,
		error
	}: {
		streams: (Stream & TrackChoice)[];
		extras: Extra[];
		container: Container;
		loading: boolean;
		error: string;
	} = $props();

	const icon: Record<string, string> = { video: '🎞', audio: '🔊', subtitle: '💬', attachment: '📎', data: '⚙' };

	function addFiles(files: FileList | null) {
		for (const file of files ?? []) {
			const codec = extraCodec(file);
			const kind = ['subrip', 'webvtt', 'ass'].includes(codec) ? 'subtitle' : 'audio';
			const lang = /\.([a-z]{3})\.[a-z0-9]+$/i.exec(file.name)?.[1]?.toLowerCase() ?? '';
			extras.push({ file, kind, keep: true, default: false, forced: false, language: lang, title: '' });
		}
	}

	/** Only one default track per type; clicking another moves the flag. */
	function setDefault(t: TrackChoice & { type?: string; kind?: string }, on: boolean) {
		const type = t.type ?? t.kind;
		if (on) {
			for (const s of streams) if (s.type === type) s.default = false;
			for (const e of extras) if (e.kind === type) e.default = false;
		}
		t.default = on;
	}

	const fitNote = (type: Stream['type'], codec: string) => {
		const f = streamFit(container, type, codec);
		if (f === null) return `${codec} can't go into ${container.toUpperCase()}`;
		if (f !== 'copy') return `converted to ${f}`;
		return '';
	};
	const input = 'w-full rounded border border-line bg-white px-1 py-0.5';
</script>

{#snippet row(t: TrackChoice, type: Stream['type'], codec: string, detail: string, remove?: () => void)}
	{@const note = fitNote(type, codec)}
	{@const blocked = note.includes("can't")}
	<tr class="border-t border-line align-middle {t.keep && !blocked ? '' : 'opacity-50'}">
		<td class="py-1 pr-1"><input type="checkbox" class="accent-accent" bind:checked={t.keep} disabled={blocked} /></td>
		<td class="pr-1 whitespace-nowrap">
			<span title={type}>{icon[type]}</span>
			<span class="font-medium">{codec}</span>
			<div class="text-[10px] text-mute">{detail}</div>
			{#if note}<div class="text-[10px] {blocked ? 'text-red-600' : 'text-amber-700'}">{note}</div>{/if}
		</td>
		<td class="w-12 pr-1">
			{#if type === 'audio' || type === 'subtitle' || type === 'video'}
				<input class={input} maxlength="3" placeholder="und" bind:value={t.language} />
			{/if}
		</td>
		<td class="pr-1"><input class={input} placeholder="Title" bind:value={t.title} /></td>
		<td class="text-center">
			{#if type === 'audio' || type === 'subtitle'}
				<input type="checkbox" class="accent-accent" checked={t.default} onchange={(e) => setDefault(t as TrackChoice & { type: string }, e.currentTarget.checked)} />
			{/if}
		</td>
		<td class="text-center">
			{#if type === 'subtitle'}<input type="checkbox" class="accent-accent" bind:checked={t.forced} />{/if}
		</td>
		<td class="text-right">
			{#if remove}<button type="button" class="px-1 text-mute hover:text-red-600" aria-label="Remove" onclick={remove}>✕</button>{/if}
		</td>
	</tr>
{/snippet}

<div class="flex flex-col gap-3 text-xs">
	<label class="flex items-center gap-2">
		<span class="flex items-center gap-1.5 text-mute">Container <InfoHint text={explain.container} /></span>
		<select class="rounded-md border border-line bg-white px-1.5 py-1" bind:value={container}>
			<option value="mkv">MKV</option>
			<option value="mp4">MP4</option>
			<option value="mov">MOV</option>
			<option value="webm">WebM</option>
		</select>
	</label>

	<div>
		<div class="mb-1 flex items-center gap-1.5 text-mute">Tracks <InfoHint text={`${explain.language} ${explain.disposition.default} ${explain.disposition.forced}`} /></div>
		{#if loading}
			<p class="rounded-md bg-slate-100 p-2 text-mute">Loading ffmpeg.wasm to read all tracks…</p>
		{:else if error}
			<p class="rounded-md bg-red-50 p-2 text-red-700">{error}</p>
		{:else}
			<table class="w-full">
				<thead class="text-[10px] text-mute">
					<tr><th></th><th class="text-left font-normal">Track</th><th class="text-left font-normal">Lang</th><th class="text-left font-normal">Title</th><th class="font-normal">Default</th><th class="font-normal">Forced</th><th></th></tr>
				</thead>
				<tbody>
					{#each streams as s (s.index)}
						{@render row(s, s.type, s.codec, s.detail)}
					{/each}
					{#each extras as e, i (e)}
						{@render row(e, e.kind, extraCodec(e.file), e.file.name, () => extras.splice(i, 1))}
					{/each}
				</tbody>
			</table>
			{#if streams.some((s) => s.type === 'subtitle' || extras.some((e) => e.kind === 'subtitle')) && (container === 'mp4' || container === 'mov')}
				<p class="mt-1 flex items-start gap-1 text-mute">Text subtitles become mov_text. <InfoHint text={explain.movText} /></p>
			{/if}
		{/if}
	</div>

	<label class="flex w-fit cursor-pointer items-center gap-1.5 rounded-md border border-line bg-white px-2 py-1 hover:border-accent hover:text-accent">
		+ Add audio or subtitle file
		<input type="file" multiple accept=".srt,.vtt,.ass,.ssa,.m4a,.aac,.mp3,.opus,.ogg,.flac,.ac3,.eac3,.wav" class="hidden" onchange={(e) => (addFiles(e.currentTarget.files), (e.currentTarget.value = ''))} />
		<InfoHint text={explain.extras} />
	</label>
</div>
