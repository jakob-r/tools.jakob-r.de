<script lang="ts">
	import CopyButton from '#lib/core/CopyButton.svelte';
	import type { Command } from './commands';

	let { commands, names, note }: { commands: Command[]; /** path → display name */ names: Record<string, string>; note?: string } =
		$props();

	let hover = $state<string | null>(null);

	const show = (a: string) => {
		let s = names[a] ?? a;
		for (const [p, n] of Object.entries(names)) s = s.replaceAll(p, n);
		return /[\s'"&|;<>()$]/.test(s) ? `'${s.replaceAll("'", `'\\''`)}'` : s;
	};
	const text = $derived(commands.map((c) => ['ffmpeg', ...c.parts.flatMap((p) => p.args.map(show))].join(' ')).join('\n'));
</script>

<div class="flex flex-col gap-2 text-xs">
	{#if note}<p class="text-mute">{note}</p>{/if}
	<div class="relative rounded-lg bg-slate-900 p-2.5 pr-8 font-mono text-[11px] leading-relaxed text-slate-100">
		<div class="absolute top-1.5 right-1.5"><CopyButton {text} /></div>
		{#each commands as c, i (i)}
			<div class={i ? 'mt-2 border-t border-slate-700 pt-2' : ''}>
				<span class="text-slate-400">ffmpeg</span>
				{#each c.parts as p, j (j)}
					{' '}<span
						class="cursor-help rounded px-0.5 hover:bg-indigo-500/40 {hover === p.explain ? 'bg-indigo-500/40' : ''}"
						role="note"
						onpointerenter={() => (hover = p.explain)}>{p.args.map(show).join(' ')}</span
					>
				{/each}
			</div>
		{/each}
	</div>
	<p class="min-h-10 rounded-lg bg-accent-soft p-2 text-ink">
		{hover ?? 'Point at a part of the command to see what it does.'}
	</p>
</div>
