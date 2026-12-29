<script lang="ts">
	import CopyButton from '#lib/core/CopyButton.svelte';
	import InfoHint from '#lib/core/InfoHint.svelte';
	import SplitPane from '#lib/core/SplitPane.svelte';
	import DiffColumn from './DiffColumn.svelte';
	import {
		defaultOptions,
		diffJson,
		formatPath,
		kinds,
		markdownReport,
		patternFor,
		suggestMatchKeys,
		type DiffNode,
		type DiffResult,
		type Kind,
		type Options
	} from './diff.ts';
	import { formatJson, parseJson, type ParseResult } from './parse.ts';
	import { buildRows, foldKey } from './view.ts';

	type Side = 'left' | 'right';
	const sides: Side[] = ['left', 'right'];
	const title = { left: 'Left', right: 'Right' };
	const kindLabels: Record<Kind, string> = {
		added: '+ added',
		removed: '− removed',
		changed: '~ changed',
		type: '! type',
		moved: '↕ moved'
	};
	const kindColors: Record<Kind, string> = {
		added: 'bg-green-100 text-green-800',
		removed: 'bg-red-100 text-red-800',
		changed: 'bg-amber-100 text-amber-800',
		type: 'bg-purple-100 text-purple-800',
		moved: 'bg-sky-100 text-sky-800'
	};

	let text = $state({ left: '', right: '' });
	let editing = $state({ left: false, right: false });
	let parsed = $state.raw<Record<Side, ParseResult | null>>({ left: null, right: null });
	let options = $state<Options>({ ...defaultOptions });
	let orientation = $state<'horizontal' | 'vertical'>('horizontal');
	let sortKeys = $state(false);
	let onlyDifferences = $state(false);
	let kind = $state<Kind | null>(null);
	let query = $state('');
	let ignoreInput = $state('');
	let folded = $state.raw(new Set<string>());
	let dragging = $state<Side | null>(null);
	let fileError = $state<string | null>(null);

	// Parse shortly after typing stops, so large documents stay editable.
	const timers: Partial<Record<Side, ReturnType<typeof setTimeout>>> = {};
	function parse(side: Side) {
		clearTimeout(timers[side]);
		parsed = { ...parsed, [side]: text[side].trim() ? parseJson(text[side]) : null };
	}
	function typed(side: Side) {
		editing[side] = true;
		clearTimeout(timers[side]);
		timers[side] = setTimeout(() => parse(side), text[side].length > 200_000 ? 500 : 120);
	}

	function beautify(side: Side) {
		parse(side);
		const result = parsed[side];
		if (result?.ok) text[side] = formatJson(result.node);
	}

	/** Content that arrives in one go (file, paste, drop) goes straight to the comparison. */
	function load(side: Side, content: string) {
		text[side] = content;
		beautify(side);
		editing[side] = false;
		fileError = null;
		if (!content.trim()) return;
		folded = new Set();
	}

	async function openFile(side: Side, file: File | undefined) {
		if (!file) return;
		try {
			load(side, await file.text());
		} catch {
			fileError = `Could not read ${file.name}.`;
		}
	}

	async function paste(side: Side) {
		try {
			load(side, await navigator.clipboard.readText());
		} catch {
			fileError = 'The browser did not allow reading the clipboard. Paste into the pane instead.';
		}
	}

	function onPaste(side: Side, event: ClipboardEvent & { currentTarget: HTMLTextAreaElement }) {
		const area = event.currentTarget;
		const replacesAll = area.selectionStart === 0 && area.selectionEnd === area.value.length;
		if (!replacesAll) return;
		const content = event.clipboardData?.getData('text/plain');
		if (!content) return;
		event.preventDefault();
		load(side, content);
	}

	/** Both panes leave edit mode: a comparison needs both sides. */
	function compare() {
		for (const side of sides) {
			beautify(side);
			editing[side] = false;
		}
	}

	const ready = $derived(parsed.left?.ok === true && parsed.right?.ok === true);
	const result = $derived(
		parsed.left?.ok && parsed.right?.ok ? diffJson(parsed.left.node, parsed.right.node, options) : null
	);
	// The last comparison stays visible (dimmed) while the other side is being typed.
	let last: DiffResult | null = null;
	const shown = $derived.by(() => {
		if (result) last = result;
		else if (!text.left.trim() || !text.right.trim()) last = null;
		return last;
	});
	const view = $derived(
		shown
			? buildRows(shown.root, { sortKeys, onlyDifferences, kind: shown.counts[kind!] ? kind : null, query, folded })
			: { rows: [], matchCount: 0 }
	);
	const rows = $derived(view.rows);
	const width = $derived(
		rows.reduce((max, r) => {
			for (const l of [r.left, r.right])
				if (l) max = Math.max(max, l.depth * 2 + (l.key ? l.key.length + 2 : 0) + l.text.length);
			return max;
		}, 0)
	);
	const suggestions = $derived(
		parsed.left?.ok && parsed.right?.ok ? suggestMatchKeys(parsed.left.node, parsed.right.node) : []
	);
	const matchKeys = $derived(
		options.matchKey && !suggestions.includes(options.matchKey) ? [options.matchKey, ...suggestions] : suggestions
	);
	const diffRows = $derived(rows.flatMap((r, i) => (r.start ? [i] : [])));
	const matchRows = $derived(rows.flatMap((r, i) => (r.match ? [i] : [])));

	// --- Scrolling and jumping ---
	let columns = $state<Record<Side, HTMLDivElement | undefined>>({ left: undefined, right: undefined });
	let heights = $state({ left: 0, right: 0 });
	let scrollTop = $state(0);
	let current = $state(-1);

	function onScroll(el: HTMLDivElement) {
		scrollTop = el.scrollTop;
		for (const other of Object.values(columns)) {
			if (!other || other === el) continue;
			if (other.scrollTop !== el.scrollTop) other.scrollTop = el.scrollTop;
			if (other.scrollLeft !== el.scrollLeft) other.scrollLeft = el.scrollLeft;
		}
	}

	// A column that appears (leaving edit mode) starts where the other one is.
	$effect(() => {
		for (const el of Object.values(columns)) if (el) el.scrollTop = scrollTop;
	});

	$effect(() => {
		rows;
		current = -1;
	});

	function jump(list: number[], step: 1 | -1) {
		if (!list.length) return;
		const next =
			step === 1
				? (list.find((i) => i > current) ?? list[0])
				: ([...list].reverse().find((i) => i < current) ?? list[list.length - 1]);
		current = next;
		for (const el of Object.values(columns)) el?.scrollTo({ top: Math.max(0, next * 20 - 60) });
	}

	// --- Node actions ---
	function toggleFold(node: DiffNode) {
		const next = new Set(folded);
		const key = foldKey(node);
		if (!next.delete(key)) next.add(key);
		folded = next;
	}

	const copy = (value: string) => navigator.clipboard.writeText(value).catch(() => {});

	function ignore(pattern: string) {
		const p = pattern.trim();
		if (p && !options.ignorePaths.includes(p)) options.ignorePaths = [...options.ignorePaths, p];
	}

	function saveReport() {
		if (!result) return;
		const a = document.createElement('a');
		a.href = URL.createObjectURL(new Blob([markdownReport(result, options)], { type: 'text/markdown' }));
		a.download = 'json-diff.md';
		a.click();
		URL.revokeObjectURL(a.href);
	}

	const button =
		'rounded-md border border-line bg-white px-2.5 py-1 text-xs hover:border-accent hover:text-accent disabled:opacity-40 disabled:hover:border-line disabled:hover:text-ink';
	const check = 'flex items-center gap-1.5 whitespace-nowrap';
</script>

<div class="flex h-full flex-col">
	<div class="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-white px-4 py-2 text-xs">
		<div class="flex items-center gap-2">
			<h1 class="text-sm font-semibold">JSON Diff</h1>
			<InfoHint
				text="Compares the structure of two JSON documents, not their lines. The options only change what counts as a difference, never your data. In the comparison, the right side follows the order of the left so that lines match up. Hover over a line to copy its path or value, or to ignore it."
			/>
		</div>
		<label class={check}><input type="checkbox" bind:checked={options.ignoreKeyOrder} /> Ignore key order</label>
		<label class={check}><input type="checkbox" bind:checked={options.ignoreArrayOrder} /> Ignore array order</label>
		<div class={check}>
			Match array items by
			<select bind:value={options.matchKey} aria-label="Match array items by" class="rounded border border-line bg-white px-1 py-0.5">
				<option value="">content</option>
				{#each matchKeys as key (key)}
					<option value={key}>{key}</option>
				{/each}
			</select>
			{#if !options.matchKey && suggestions.length}
				<button type="button" class={button} onclick={() => (options.matchKey = suggestions[0])}>
					Use “{suggestions[0]}”
				</button>
			{/if}
		</div>
		<span class="flex items-center gap-2 whitespace-nowrap">
			Ignore case:
			<label class={check}><input type="checkbox" bind:checked={options.ignoreValueCase} /> values</label>
			<label class={check}><input type="checkbox" bind:checked={options.ignoreKeyCase} /> keys</label>
		</span>
		<form
			class="flex items-center gap-1.5"
			onsubmit={(e) => {
				e.preventDefault();
				ignore(ignoreInput);
				ignoreInput = '';
			}}
		>
			<input
				bind:value={ignoreInput}
				placeholder="Ignore path…"
				aria-label="Ignore path"
				class="w-32 rounded border border-line px-2 py-1"
			/>
			<InfoHint text="A key name like updatedAt ignores it everywhere. A path like items[*].etag ignores it only there; * stands for any key or index. Press Enter to add." />
			{#each options.ignorePaths as path (path)}
				<button
					type="button"
					class="rounded bg-accent-soft px-1.5 py-0.5 font-mono text-accent hover:line-through"
					aria-label="Stop ignoring {path}"
					onclick={() => (options.ignorePaths = options.ignorePaths.filter((p) => p !== path))}>{path} ×</button
				>
			{/each}
		</form>
		<div class="ml-auto flex items-center gap-2">
			<button
				type="button"
				class={button}
				onclick={() => (orientation = orientation === 'horizontal' ? 'vertical' : 'horizontal')}
			>
				{orientation === 'horizontal' ? 'Stack panes' : 'Side by side'}
			</button>
			{#if result}
				<CopyButton text={markdownReport(result, options)} label="Copy report" />
				<button type="button" class={button} onclick={saveReport}>Save report</button>
			{/if}
		</div>
	</div>

	<div class="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-white px-4 py-1.5 text-xs">
		<div class="flex items-center gap-1.5">
			<input
				type="search"
				bind:value={query}
				onkeydown={(e) => e.key === 'Enter' && jump(matchRows, e.shiftKey ? -1 : 1)}
				placeholder="Search both sides…"
				aria-label="Search both sides"
				class="w-48 rounded border border-line px-2 py-1"
			/>
			{#if query.trim()}
				<span class="text-mute">{view.matchCount} {view.matchCount === 1 ? 'match' : 'matches'}</span>
				<button type="button" class={button} aria-label="Previous match" onclick={() => jump(matchRows, -1)}>↑</button>
				<button type="button" class={button} aria-label="Next match" onclick={() => jump(matchRows, 1)}>↓</button>
			{/if}
		</div>
		<label class={check}><input type="checkbox" bind:checked={onlyDifferences} /> Only differences</label>
		<label class={check}><input type="checkbox" bind:checked={sortKeys} /> Sort keys</label>
		{#if result}
			{#if result.total === 0}
				<span class="rounded bg-green-100 px-2 py-0.5 font-medium text-green-800">✓ No differences</span>
			{:else}
				<div class="flex items-center gap-1.5">
					<span class="font-medium">{result.total} {result.total === 1 ? 'difference' : 'differences'}</span>
					{#each kinds.filter((k) => result.counts[k]) as k (k)}
						<button
							type="button"
							aria-pressed={kind === k}
							class="rounded px-1.5 py-0.5 {kindColors[k]} {kind === k ? 'ring-2 ring-accent' : ''}"
							onclick={() => (kind = kind === k ? null : k)}>{result.counts[k]} {kindLabels[k]}</button
						>
					{/each}
					<button type="button" class={button} aria-label="Previous difference" onclick={() => jump(diffRows, -1)}
						>↑ Prev</button
					>
					<button type="button" class={button} aria-label="Next difference" onclick={() => jump(diffRows, 1)}
						>↓ Next</button
					>
				</div>
			{/if}
			{#if result.collisions.length}
				<span class="text-amber-700">⚠ Keys differing only in case are compared exactly: {result.collisions.join(', ')}</span>
			{/if}
		{/if}
		{#if fileError}
			<span class="text-red-700">✕ {fileError}</span>
		{/if}
	</div>

	{#snippet pane(side: Side)}
		{@const state = parsed[side]}
		{@const other = side === 'left' ? 'right' : 'left'}
		{@const editor = editing[side] || !shown || state?.ok === false || !text[side].trim()}
		<div
			class="flex min-h-0 flex-1 flex-col {dragging === side ? 'ring-2 ring-accent ring-inset' : ''}"
			role="group"
			aria-label="{title[side]} JSON"
			ondragover={(e) => {
				e.preventDefault();
				dragging = side;
			}}
			ondragleave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && (dragging = null)}
			ondrop={(e) => {
				e.preventDefault();
				dragging = null;
				const file = e.dataTransfer?.files[0];
				if (file) openFile(side, file);
				else load(side, e.dataTransfer?.getData('text/plain') ?? '');
			}}
		>
			<div class="flex shrink-0 items-center gap-2 border-b border-line bg-slate-50 px-3 py-1.5 text-xs">
				<span class="font-medium text-mute">{title[side]}</span>
				{#if state?.ok && state.duplicates.length}
					<span class="truncate text-amber-700">⚠ Duplicate keys, the last one counts: {state.duplicates.join(', ')}</span>
				{/if}
				<div class="ml-auto flex items-center gap-2">
					{#if shown && text[side].trim() && state?.ok}
						<button
							type="button"
							class={button}
							onclick={() => (editing[side] ? compare() : (editing[side] = true))}
							>{editing[side] ? 'Compare' : 'Edit'}</button
						>
					{/if}
					<label class="{button} cursor-pointer">
						Open file
						<input
							type="file"
							accept=".json,application/json,text/plain"
							class="sr-only"
							onchange={(e) => {
								openFile(side, e.currentTarget.files?.[0]);
								e.currentTarget.value = '';
							}}
						/>
					</label>
					<button type="button" class={button} onclick={() => paste(side)}>Paste</button>
				</div>
			</div>
			{#if state?.ok === false}
				<div class="shrink-0 border-b border-red-200 bg-red-50 px-3 py-1.5 text-xs text-red-700">
					✕ Line {state.line}, column {state.column}: {state.error}
				</div>
			{/if}
			{#if editor}
				<textarea
					bind:value={text[side]}
					oninput={() => typed(side)}
					onpaste={(e) => onPaste(side, e)}
					onblur={() => beautify(side)}
					spellcheck="false"
					autocapitalize="off"
					wrap="off"
					placeholder="Paste, type or drop JSON here"
					aria-label="{title[side]} JSON text"
					class="min-h-0 flex-1 resize-none bg-transparent p-3 font-mono text-[13px] leading-5 outline-none"
				></textarea>
			{:else}
				{#if !ready}
					<div class="shrink-0 border-b border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-amber-800">
						Out of date: fix the JSON on the {other} first.
					</div>
				{/if}
				<div class="flex min-h-0 flex-1 flex-col {ready ? '' : 'opacity-50'}">
					{#if rows.length}
						<DiffColumn
							{rows}
							{side}
							{width}
							{current}
							{scrollTop}
							bind:element={columns[side]}
							bind:height={heights[side]}
							onscroll={onScroll}
							onfold={toggleFold}
							oncopypath={(node) => copy(formatPath(node.path))}
							oncopyvalue={(node, s) => {
								const value = node[s];
								if (value) copy(value.t === 'string' ? value.v : formatJson(value));
							}}
							onignore={(node) => ignore(patternFor(node.path))}
						/>
					{:else}
						<p class="p-4 text-sm text-mute">Nothing matches the search and filter.</p>
					{/if}
				</div>
			{/if}
		</div>
	{/snippet}

	<div class="min-h-0 flex-1">
		<SplitPane {orientation}>
			{#snippet first()}{@render pane(sides[0])}{/snippet}
			{#snippet second()}{@render pane(sides[1])}{/snippet}
		</SplitPane>
	</div>
</div>
