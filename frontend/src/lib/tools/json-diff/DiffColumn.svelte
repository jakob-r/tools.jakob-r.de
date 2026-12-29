<script lang="ts">
	import type { DiffNode } from './diff.ts';
	import type { Row } from './view.ts';

	let {
		rows,
		side,
		width,
		current,
		element = $bindable(),
		height = $bindable(0),
		scrollTop,
		onscroll,
		onfold,
		oncopypath,
		oncopyvalue,
		onignore
	}: {
		rows: Row[];
		side: 'left' | 'right';
		/** Longest line of either side in characters, so both sides scroll equally far. */
		width: number;
		current: number;
		element?: HTMLDivElement;
		height?: number;
		scrollTop: number;
		onscroll: (el: HTMLDivElement) => void;
		onfold: (node: DiffNode) => void;
		oncopypath: (node: DiffNode) => void;
		oncopyvalue: (node: DiffNode, side: 'left' | 'right') => void;
		onignore: (node: DiffNode) => void;
	} = $props();

	const ROW = 20;
	// Only the visible rows are in the DOM, which keeps large documents usable.
	const first = $derived(Math.max(0, Math.min(Math.floor(scrollTop / ROW) - 10, rows.length - 1)));
	const slice = $derived(rows.slice(first, first + Math.ceil(height / ROW) + 25));

	const marks = {
		added: { sign: '+', bg: 'bg-green-100', label: 'Added' },
		removed: { sign: '−', bg: 'bg-red-100', label: 'Removed' },
		changed: { sign: '~', bg: 'bg-amber-100', label: 'Changed' },
		type: { sign: '!', bg: 'bg-purple-100', label: 'Type changed' },
		moved: { sign: '↕', bg: 'bg-sky-100', label: 'Moved' },
		same: { sign: '', bg: 'bg-white', label: '' },
		ignored: { sign: '∅', bg: 'bg-white opacity-45', label: 'Ignored' }
	};
	const tones = {
		string: 'text-green-700',
		number: 'text-amber-700',
		boolean: 'text-purple-600',
		null: 'text-purple-600',
		object: 'text-slate-500',
		array: 'text-slate-500',
		punct: 'text-slate-500'
	};
	const action = 'rounded border border-line bg-white px-1.5 text-[11px] leading-4 text-mute hover:border-accent hover:text-accent';
</script>

<div
	bind:this={element}
	bind:clientHeight={height}
	onscroll={(e) => onscroll(e.currentTarget)}
	class="min-h-0 flex-1 overflow-auto font-mono text-[13px] leading-5"
	aria-label="{side} comparison"
	role="region"
>
	<div style="height: {rows.length * ROW}px; min-width: calc({width}ch + 4rem)" class="relative">
		<div style="transform: translateY({first * ROW}px)">
			{#each slice as row, i (first + i)}
				{@const line = row[side]}
				{@const mark = marks[row.status]}
				<div
					class="group flex h-5 whitespace-pre {line ? mark.bg : 'bg-slate-100'} {first + i === current
						? 'shadow-[inset_0_0_0_2px_var(--color-accent)]'
						: ''}"
				>
					<span class="sticky left-0 flex w-8 shrink-0 bg-inherit select-none">
						<span class="w-4 text-center text-mute" aria-label={mark.label}>{line ? mark.sign : ''}</span>
						{#if line && row.fold}
							<button
								type="button"
								class="w-4 text-mute hover:text-accent"
								aria-label={row.fold === 'open' ? 'Fold' : 'Unfold'}
								onclick={() => onfold(row.node)}>{row.fold === 'open' ? '▾' : '▸'}</button
							>
						{:else if line && row.start && row.status === 'same'}
							<span class="w-4 text-center text-amber-600" aria-label="Contains differences">•</span>
						{/if}
					</span>
					{#if line}
						<span
							class="{row.hidden ? 'text-slate-400 italic' : ''} {row.match ? 'rounded-sm bg-yellow-300' : ''}"
							style="margin-left: {line.depth * 2}ch"
							>{#if line.key !== undefined}<span class="text-indigo-700">{line.key}</span>{': '}{/if}<span
								class={tones[line.type]}>{line.text}</span
							></span
						>
						{#if !row.hidden && (row.node.path.length > 0 || row.fold)}
							<span class="sticky right-1 ml-auto hidden items-center gap-1 pl-2 font-sans select-none group-hover:flex">
								<button type="button" class={action} onclick={() => oncopypath(row.node)}>Copy path</button>
								<button type="button" class={action} onclick={() => oncopyvalue(row.node, side)}>Copy value</button>
								{#if row.node.path.length > 0}
									<button type="button" class={action} onclick={() => onignore(row.node)}>Ignore</button>
								{/if}
							</span>
						{/if}
					{/if}
				</div>
			{/each}
		</div>
	</div>
</div>
