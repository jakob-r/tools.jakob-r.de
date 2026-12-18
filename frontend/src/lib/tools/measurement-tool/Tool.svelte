<script lang="ts">
	import CopyButton from '#lib/core/CopyButton.svelte';
	import InfoHint from '#lib/core/InfoHint.svelte';
	import { onDestroy, onMount, tick } from 'svelte';
	import { terraceSvg } from './example';
	import { download, exportPng } from './exportImage';
	import { centroid, correctionMatrix, fmt, quadOk, unitNames, units, type Unit } from './geometry';
	import { ACCEPT, importImage, type Picture } from './importImage';
	import MeasureCanvas, { type Mode } from './MeasureCanvas.svelte';
	import {
		areaText,
		boxSize,
		emptyDoc,
		lengthText,
		metersPerUnit,
		palette,
		shapeArea,
		shapeNames,
		shapePerimeter,
		table,
		totalArea,
		totalLength,
		valueText,
		type Doc,
		type ShapeKind
	} from './model';
	import { clearLast, isSessionFile, loadLast, readSessionFile, sessionJson, storeLast } from './session';
	import { Warper, type Warped } from './warp';

	let picture = $state.raw<Picture | null>(null);
	let loading = $state(false);
	let fileError = $state('');
	let dragOver = $state(false);
	let doc = $state<Doc>(emptyDoc());
	let mode = $state<Mode>('select');
	let areaShape = $state<ShapeKind>('rect');
	/** Where the shape menu opens (below the Area caret), or null while closed. */
	let shapeMenu = $state<{ x: number; y: number } | null>(null);
	let selected = $state<string | null>(null);
	let activeGroup = $state<string | null>(null);
	let names = $state(true);
	let showCorrected = $state(true);
	let canvas = $state<MeasureCanvas>();
	let scaleInput = $state<HTMLInputElement>();

	const correctionValid = $derived(
		!!doc.correction &&
			(doc.correction.kind === 'quad'
				? quadOk(doc.correction.pts)
				: doc.correction.r1 > 0 && doc.correction.r2 > 0)
	);
	const H = $derived(correctionValid ? correctionMatrix($state.snapshot(doc.correction)) : correctionMatrix(null));
	const mpu = $derived(metersPerUnit(doc, H));
	const editingCorrection = $derived(mode === 'quad' || mode === 'ellipse');

	// --- Corrected image --------------------------------------------------------------------

	let warper: Warper | null = null;
	let warped = $state.raw<Warped | null>(null);
	const corrected = $derived(showCorrected && correctionValid && !editingCorrection && !!warped);

	$effect(() => {
		const p = picture;
		const m = H;
		if (!p || !correctionValid || !showCorrected) {
			warped = null;
			return;
		}
		warper ??= new Warper();
		const c = doc.correction!;
		const anchor = c.kind === 'quad' ? centroid(c.pts) : c.c;
		warped = warper.ok ? warper.render(p.source, p.width, p.height, m, anchor) : null;
	});

	// --- Undo -------------------------------------------------------------------------------

	let history: string[] = [];
	let at = -1;
	let canUndo = $state(false);
	let canRedo = $state(false);

	function commit() {
		const snap = JSON.stringify($state.snapshot(doc));
		if (history[at] === snap) return;
		history = [...history.slice(0, at + 1), snap].slice(-200);
		at = history.length - 1;
		canUndo = at > 0;
		canRedo = false;
		keep();
	}
	function restore(i: number) {
		at = i;
		doc = JSON.parse(history[i]);
		canUndo = at > 0;
		canRedo = at < history.length - 1;
		if (selected && selected !== 'scale' && selected !== 'correction' && !findItem(selected)) selected = null;
		keep();
		if (activeGroup && !doc.groups.some((g) => g.id === activeGroup)) activeGroup = doc.groups[0]?.id ?? null;
	}
	const undo = () => at > 0 && restore(at - 1);
	const redo = () => at < history.length - 1 && restore(at + 1);
	const findItem = (id: string) =>
		doc.measures.find((m) => m.id === id) ?? doc.shapes.find((s) => s.id === id) ?? doc.groups.find((g) => g.id === id);

	// --- Keeping work -------------------------------------------------------------------------

	/** The last session, offered on the start page. */
	let last = $state.raw<Awaited<ReturnType<typeof loadLast>>>(null);
	let keepTimer: ReturnType<typeof setTimeout> | undefined;

	onMount(async () => {
		last = await loadLast();
	});

	/** Copies the session into this browser's storage shortly after each change. */
	function keep() {
		clearTimeout(keepTimer);
		keepTimer = setTimeout(() => {
			if (picture) storeLast({ doc: $state.snapshot(doc) as Doc, file: picture.file, page: picture.page });
		}, 400);
	}

	async function save() {
		if (!picture) return;
		const json = await sessionJson({ doc: $state.snapshot(doc) as Doc, file: picture.file, page: picture.page });
		download(new Blob([json], { type: 'application/json' }), `${fileName.replace(/-measured$/, '')}.measure.json`);
	}

	/** Opens an image, or a saved session (JSON with the image inside). */
	async function openAny(file: File | undefined | null) {
		if (!file) return;
		if (!isSessionFile(file)) return open(file);
		try {
			const s = await readSessionFile(file);
			await open(s.file, s.page, false, s.doc);
		} catch (e) {
			fileError = e instanceof Error ? e.message : String(e);
		}
	}

	// --- Files ------------------------------------------------------------------------------

	async function open(file: File | undefined | null, page = 1, keepDrawing = false, withDoc?: Doc) {
		if (!file) return;
		loading = true;
		try {
			const p = await importImage(file, page);
			fileError = '';
			const sameSize = picture && picture.width === p.width && picture.height === p.height;
			picture = p;
			// A new image starts fresh; another page of the same size keeps the drawing.
			if (!(keepDrawing && sameSize)) {
				doc = withDoc ?? { ...emptyDoc(), unit: doc.unit };
				history = [];
				at = -1;
				commit();
				selected = null;
				activeGroup = null;
				mode = 'select';
			}
			keep();
			await tick();
			requestAnimationFrame(() => canvas?.fit());
		} catch (e) {
			fileError = e instanceof Error ? e.message : String(e);
		} finally {
			loading = false;
		}
	}

	function openExample() {
		open(new File([terraceSvg()], 'terrace-example.svg', { type: 'image/svg+xml' }));
	}

	function paste(e: ClipboardEvent) {
		const t = e.target as HTMLElement;
		if (t.closest?.('input, textarea, [contenteditable]')) return;
		const item = [...(e.clipboardData?.items ?? [])].find((i) => i.kind === 'file');
		const file = item?.getAsFile();
		if (file) {
			e.preventDefault();
			openAny(file);
		}
	}

	onDestroy(() => {
		if (picture?.source instanceof ImageBitmap) picture.source.close();
	});

	const fileName = $derived(
		`${(picture?.name ?? 'measurement').replace(/\.[^.]+$/, '')}${picture && picture.pages > 1 ? `-p${picture.page}` : ''}-measured`
	);

	// --- Actions ----------------------------------------------------------------------------

	const modes: { id: Mode; label: string; hint: string }[] = [
		{ id: 'select', label: 'Select', hint: 'Drag points or lines to adjust them. Drag the background to pan, scroll to zoom. Space-drag or right-drag pans in every mode.' },
		{
			id: 'distance',
			label: 'Distance',
			hint: 'Press, drag and release for a line. Or click point after point for a path, and finish with a double click, Enter or Escape. Hold Shift for 15° steps. In Select, double-click a line to add a bend; Alt-click a bend to remove it.'
		},
		{ id: 'angle', label: 'Angle', hint: 'Click the end of the first arm, the corner, then the end of the second arm.' },
		{
			id: 'area',
			label: 'Area',
			hint: 'Rectangle and ellipse: press at one corner and drag to the other; Shift for a square or circle. Polygon: click each corner, then click the first one, double-click or press Enter. With a tilt correction, shapes are true to form on the corrected plane. Drag a corner to resize; Alt-drag a corner to turn the shape.'
		},
		{ id: 'count', label: 'Count', hint: 'Click each item to count it for the selected group. Alt-click a marker to remove it.' }
	];

	function startMode(m: Mode) {
		mode = m;
		shapeMenu = null;
		if (m === 'count' && !doc.groups.length) addGroup();
		if (m === 'count' && !activeGroup) activeGroup = doc.groups[0]?.id ?? null;
	}

	function addGroup() {
		const id = crypto.randomUUID();
		const n = doc.groups.length;
		doc.groups.push({ id, name: `Group ${n + 1}`, color: palette[(n + 2) % palette.length], pts: [] });
		activeGroup = id;
		selected = id;
		commit();
	}

	function removeMeasure(id: string) {
		doc.measures = doc.measures.filter((m) => m.id !== id);
		if (selected === id) selected = null;
		commit();
	}
	function removeShape(id: string) {
		doc.shapes = doc.shapes.filter((s) => s.id !== id);
		if (selected === id) selected = null;
		commit();
	}
	function removeGroup(id: string) {
		doc.groups = doc.groups.filter((g) => g.id !== id);
		if (activeGroup === id) activeGroup = doc.groups[0]?.id ?? null;
		if (selected === id) selected = null;
		commit();
	}

	function removeSelected() {
		if (!selected) return;
		if (selected === 'scale') doc.scale = null;
		else if (selected === 'correction') doc.correction = null;
		else if (doc.measures.some((m) => m.id === selected)) return removeMeasure(selected);
		else if (doc.shapes.some((s) => s.id === selected)) return removeShape(selected);
		else if (doc.groups.some((g) => g.id === selected)) {
			// A group loses its last marker first; deleting the group itself is in the sidebar.
			const g = doc.groups.find((g) => g.id === selected)!;
			if (!g.pts.length) return;
			g.pts.pop();
		}
		selected = null;
		commit();
	}

	function keydown(e: KeyboardEvent) {
		const t = e.target as HTMLElement;
		if (t.closest('input, select, textarea, [contenteditable]')) return;
		const mod = e.metaKey || e.ctrlKey;
		if (mod && e.key.toLowerCase() === 'z') {
			e.preventDefault();
			if (e.shiftKey) redo();
			else undo();
		} else if (mod && e.key.toLowerCase() === 'y') {
			e.preventDefault();
			redo();
		} else if (!picture || mod || e.altKey) return;
		else if (e.key === 'Delete' || e.key === 'Backspace') {
			e.preventDefault();
			removeSelected();
		} else {
			const k = e.key.toLowerCase();
			const shape = ({ r: 'rect', e: 'ellipse', p: 'polygon' } as Record<string, ShapeKind>)[k];
			if (shape) {
				areaShape = shape;
				startMode('area');
			}
			const m = ({ v: 'select', d: 'distance', a: 'angle', c: 'count', s: 'scale' } as Record<string, Mode>)[k];
			if (m) startMode(m);
		}
	}

	async function focusScale() {
		await tick();
		scaleInput?.focus();
		scaleInput?.select();
	}

	function setScaleUnit(u: Unit) {
		if (!doc.scale) return;
		doc.scale.unit = u;
		doc.unit = u;
		commit();
	}

	const pxPerUnit = $derived(mpu ? units[doc.unit] / mpu : null);
	const total = $derived(doc.groups.reduce((s, g) => s + g.pts.length, 0));
	const tsv = $derived(table($state.snapshot(doc) as Doc, H));
	const distances = $derived(doc.measures.filter((m) => m.kind === 'distance').length);
	const sumLength = $derived(totalLength(doc, H));
	const sumArea = $derived(totalArea(doc, H));
	const selectedShape = $derived(doc.shapes.find((s) => s.id === selected) ?? null);
	/** The scale comes from the reference shape's true size (no scale line with a length). */
	const scaleFromReference = $derived(mpu !== null && !(doc.scale?.length && doc.scale.pts.length === 2));
</script>

<svelte:window
	onkeydown={keydown}
	onpaste={paste}
	ondragover={(e) => {
		e.preventDefault();
		dragOver = true;
	}}
	ondragleave={(e) => {
		if (!e.relatedTarget) dragOver = false;
	}}
	ondrop={(e) => {
		e.preventDefault();
		dragOver = false;
		openAny(e.dataTransfer?.files[0]);
	}}
/>

{#snippet openButton(label: string)}
	<label class="cursor-pointer rounded-md border border-line px-2.5 py-1 text-xs whitespace-nowrap hover:border-accent hover:text-accent">
		{label}
		<input type="file" accept="{ACCEPT},.json,application/json" class="hidden" onchange={(e) => openAny(e.currentTarget.files?.[0])} />
	</label>
{/snippet}

{#snippet shapeIcon(k: ShapeKind)}
	<svg viewBox="0 0 16 16" class="size-3.5" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
		{#if k === 'rect'}<rect x="2" y="4" width="12" height="8" rx="0.5" />
		{:else if k === 'ellipse'}<ellipse cx="8" cy="8" rx="6" ry="4.5" />
		{:else}<path d="M3 12 L2.5 6 L8 2.5 L13.5 6.5 L11 13 Z" stroke-linejoin="round" />{/if}
	</svg>
{/snippet}

{#snippet button(label: string, onclick: () => void, active = false, danger = false)}
	<button
		type="button"
		{onclick}
		class="rounded-md border px-2.5 py-1 whitespace-nowrap {active
			? 'border-accent bg-accent text-white'
			: danger
				? 'border-line hover:border-red-400 hover:text-red-600'
				: 'border-line hover:border-accent hover:text-accent'}">{label}</button
	>
{/snippet}

{#snippet remove(label: string, onclick: () => void)}
	<button
		type="button"
		onclick={(e) => {
			e.stopPropagation();
			onclick();
		}}
		class="text-mute hover:text-red-600"
		aria-label={label}>✕</button
	>
{/snippet}

<div class="relative flex h-full flex-col">
	<div class="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-line bg-white px-4 py-2 text-sm">
		<h1 class="font-semibold whitespace-nowrap">Measurement Tool</h1>
		<InfoHint
			text="Measure distances, paths, areas and angles and count things on a photo, scan or plan. Set the scale with a line of known length. If the photo was taken at an angle, mark something that is really a square or a circle and the tool corrects for the tilt. Your work is kept in this browser; Save gives you a file with the image inside."
		/>
		{@render openButton('Open image…')}
		{#if picture}
			<span class="max-w-48 truncate text-xs text-mute" title={picture.name}>{picture.name}</span>
			<div class="ml-2 flex overflow-hidden rounded-md border border-line text-xs">
				{#each modes as m}
					{#if m.id === 'area'}
						<button
							type="button"
							onclick={() => startMode('area')}
							class="flex items-center gap-1 border-r border-line py-1 pr-1.5 pl-2.5 {mode === 'area' ? 'bg-accent text-white' : 'hover:bg-accent-soft hover:text-accent'}"
							title="{shapeNames[areaShape]} ({{ rect: 'R', ellipse: 'E', polygon: 'P' }[areaShape]})"
							>{@render shapeIcon(areaShape)}Area</button
						>
						<button
							type="button"
							onclick={(e) => {
								const r = e.currentTarget.getBoundingClientRect();
								shapeMenu = shapeMenu ? null : { x: r.left, y: r.bottom + 4 };
							}}
							class="border-r border-line px-1 py-1 {mode === 'area' ? 'bg-accent text-white' : 'hover:bg-accent-soft hover:text-accent'}"
							aria-label="Choose shape"
							aria-expanded={!!shapeMenu}>▾</button
						>
					{:else}
						<button
							type="button"
							onclick={() => startMode(m.id)}
							class="border-r border-line px-2.5 py-1 last:border-r-0 {mode === m.id ? 'bg-accent text-white' : 'hover:bg-accent-soft hover:text-accent'}"
							>{m.label}</button
						>
					{/if}
				{/each}
			</div>
			{#if shapeMenu}
				<!-- Closes on any click outside. -->
				<button type="button" class="fixed inset-0 z-20 cursor-default" aria-label="Close menu" onclick={() => (shapeMenu = null)}></button>
				<div
					class="fixed z-30 flex w-40 flex-col rounded-lg border border-line bg-white py-1 text-xs shadow-lg"
					style="left: {shapeMenu.x - 80}px; top: {shapeMenu.y}px"
					role="menu"
				>
					{#each ['rect', 'ellipse', 'polygon'] as const as k}
						<button
							type="button"
							role="menuitem"
							onclick={() => {
								areaShape = k;
								startMode('area');
							}}
							class="flex items-center gap-2 px-3 py-1.5 text-left hover:bg-accent-soft hover:text-accent {areaShape === k ? 'font-semibold text-accent' : ''}"
						>
							{@render shapeIcon(k)}
							<span class="flex-1">{shapeNames[k]}</span>
							<kbd class="text-mute">{{ rect: 'R', ellipse: 'E', polygon: 'P' }[k]}</kbd>
						</button>
					{/each}
				</div>
			{/if}
			<InfoHint text={modes.find((m) => m.id === mode)?.hint ?? 'Escape returns to Select.'} />
			<div class="flex items-center gap-1 text-xs">
				<button type="button" onclick={() => canvas?.fit()} class="rounded-md border border-line px-2.5 py-1 hover:border-accent hover:text-accent">Fit</button>
				<button type="button" onclick={undo} disabled={!canUndo} class="rounded-md border border-line px-2 py-1 hover:border-accent hover:text-accent disabled:opacity-40" aria-label="Undo" title="Undo (⌘Z)">↶</button>
				<button type="button" onclick={redo} disabled={!canRedo} class="rounded-md border border-line px-2 py-1 hover:border-accent hover:text-accent disabled:opacity-40" aria-label="Redo" title="Redo (⇧⌘Z)">↷</button>
			</div>
			<div class="ml-auto flex items-center gap-3">
				<label class="flex items-center gap-1.5 text-xs text-mute">
					<input type="checkbox" bind:checked={names} class="accent-accent" />
					Names in labels
				</label>
				<button
					type="button"
					onclick={save}
					class="rounded-md border border-line px-2.5 py-1 text-xs whitespace-nowrap hover:border-accent hover:text-accent">Save</button
				>
				<span class="flex items-center gap-1.5">
					<CopyButton text={tsv} label="Copy table" />
					<InfoHint text="Copies all measurements and counts as a table, ready to paste into a spreadsheet." />
				</span>
				<button
					type="button"
					onclick={() => picture && exportPng(picture, corrected ? warped : null, $state.snapshot(doc) as Doc, H, mpu, names, fileName)}
					class="rounded-md bg-accent px-3 py-1.5 text-xs font-medium whitespace-nowrap text-white hover:bg-indigo-600"
					title="The image as shown ({corrected ? 'corrected' : 'original'}) at full resolution, with all measurements"
					>Export PNG</button
				>
			</div>
		{/if}
	</div>

	{#if fileError}
		<div class="border-b border-red-200 bg-red-50 px-4 py-1.5 text-xs text-red-700">{fileError}</div>
	{/if}

	{#if picture}
		<div class="flex min-h-0 flex-1">
			<aside class="flex w-72 shrink-0 flex-col gap-4 overflow-y-auto border-r border-line bg-white p-3 text-xs">
				{#if picture.pages > 1}
					<section class="flex items-center gap-1.5">
						<span class="font-semibold">Page</span>
						<input
							type="number"
							min="1"
							max={picture.pages}
							value={picture.page}
							onchange={(e) => open(picture!.file, +e.currentTarget.value, true)}
							class="w-14 rounded-md border border-line px-1.5 py-1 tabular-nums"
						/>
						<span class="text-mute">of {picture.pages}</span>
						{#if loading}<span class="text-mute">Loading…</span>{/if}
					</section>
				{/if}

				<section class="flex flex-col gap-2">
					<h2 class="flex items-center gap-1.5 font-semibold">
						Scale
						<InfoHint
							text="Draw a line along something whose length you know (a door, a tile, a scale bar on a plan) and enter its real length. Without a scale, lengths are shown in pixels. With a tilt correction, the scale holds for the whole corrected plane."
						/>
					</h2>
					{#if doc.scale}
						<div class="flex flex-col gap-1.5 rounded-md bg-pink-50 p-2">
							<span class="text-mute">The pink line is</span>
							<div class="flex items-center gap-1.5">
								<input
									bind:this={scaleInput}
									type="number"
									min="0"
									step="any"
									placeholder="length"
									value={doc.scale.length ?? ''}
									onchange={(e) => {
										const v = +e.currentTarget.value;
										doc.scale!.length = v > 0 ? v : null;
										commit();
									}}
									onkeydown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
									class="w-24 rounded-md border border-line bg-white px-1.5 py-1 tabular-nums"
								/>
								<select
									value={doc.scale.unit}
									onchange={(e) => setScaleUnit(e.currentTarget.value as Unit)}
									class="rounded-md border border-line bg-white px-1 py-1"
								>
									{#each unitNames as u}<option value={u}>{u}</option>{/each}
								</select>
								<span class="ml-auto flex gap-1">
									{@render button('Redraw', () => startMode('scale'), mode === 'scale')}
									{@render button('✕', () => {
										doc.scale = null;
										commit();
									}, false, true)}
								</span>
							</div>
							{#if !doc.scale.length}<span class="text-pink-700">Enter the real length to measure in {doc.scale.unit}.</span>{/if}
						</div>
					{:else}
						<div class="flex items-center gap-2">
							<span class="text-mute">{scaleFromReference ? 'Set by the true size of the green reference' : 'Not set, lengths in px'}</span>
							<span class="ml-auto">{@render button('Draw scale line', () => startMode('scale'), mode === 'scale')}</span>
						</div>
					{/if}
					{#if mpu !== null}
						<label class="flex items-center gap-1.5">
							<span class="text-mute">Show lengths in</span>
							<select
								value={doc.unit}
								onchange={(e) => {
									doc.unit = e.currentTarget.value as Unit;
									commit();
								}}
								class="rounded-md border border-line bg-white px-1 py-0.5"
							>
								{#each unitNames as u}<option value={u}>{u}</option>{/each}
							</select>
							{#if pxPerUnit && !doc.correction}
								<span class="ml-auto text-mute tabular-nums">{fmt(pxPerUnit)} px/{doc.unit}</span>
							{/if}
						</label>
					{/if}
				</section>

				<section class="flex flex-col gap-2">
					<h2 class="flex items-center gap-1.5 font-semibold">
						Tilt correction
						<InfoHint
							text="For photos taken at an angle. Square: click the four corners of something that is really a square or rectangle (a tile, a sheet of paper); this corrects perspective fully. Circle: drag out an ellipse over something round and fit its handles; this corrects stretch and tilt, not perspective. All values are measured on the corrected plane, even in the original view."
						/>
					</h2>
					<div class="flex items-center gap-1.5">
						{@render button(doc.correction?.kind === 'quad' ? 'Redraw square' : 'Square', () => startMode('quad'), mode === 'quad')}
						{@render button(doc.correction?.kind === 'ellipse' ? 'Redraw circle' : 'Circle', () => startMode('ellipse'), mode === 'ellipse')}
						{#if doc.correction}
							<span class="ml-auto">{@render button('✕', () => {
								doc.correction = null;
								commit();
							}, false, true)}</span>
						{/if}
					</div>
					{#if mode === 'quad'}
						<span class="text-mute">Click the four corners, in any order.</span>
					{:else if mode === 'ellipse'}
						<span class="text-mute">Press at the center of the round shape and drag outward.</span>
					{/if}
					{#if doc.correction?.kind === 'quad'}
						{@const c = doc.correction}
						{@const cw = c.real ? c.real.w : c.ratio >= 1 ? c.ratio : 1}
						{@const ch = c.real ? c.real.w / c.ratio : c.ratio >= 1 ? 1 : 1 / c.ratio}
						{@const setSize = (w: number, h: number) => {
							if (!(w > 0 && h > 0)) return;
							c.ratio = w / h;
							if (c.real) c.real = { w, unit: c.real.unit };
							commit();
						}}
						<label class="flex items-center gap-1.5">
							<span class="text-mute">True shape</span>
							<input
								type="number"
								min="0"
								step="any"
								value={+cw.toFixed(4)}
								onchange={(e) => setSize(+e.currentTarget.value, ch)}
								class="w-14 rounded-md border border-line px-1.5 py-0.5 tabular-nums"
							/>
							×
							<input
								type="number"
								min="0"
								step="any"
								value={+ch.toFixed(4)}
								onchange={(e) => setSize(cw, +e.currentTarget.value)}
								class="w-14 rounded-md border border-line px-1.5 py-0.5 tabular-nums"
							/>
							<select
								value={c.real?.unit ?? ''}
								onchange={(e) => {
									const u = e.currentTarget.value as Unit | '';
									c.real = u ? { w: cw, unit: u } : null;
									if (u && !doc.scale?.length) doc.unit = u;
									commit();
								}}
								class="rounded-md border border-line bg-white px-1 py-0.5"
								aria-label="Unit of the true size"
							>
								<option value="">ratio</option>
								{#each unitNames as u}<option value={u}>{u}</option>{/each}
							</select>
							<InfoHint text="Width × height of the real rectangle; width runs along the top edge as you see it. 1 × 1 is a square; an A4 sheet is 21 × 29.7. Pick a unit and the reference sets the scale too, so you need no scale line; with “ratio” only the proportions count." />
						</label>
						{#if !correctionValid}<span class="text-red-600">The four corners must form a convex shape.</span>{/if}
					{/if}
					{#if doc.correction?.kind === 'ellipse'}
						{@const c = doc.correction}
						<label class="flex items-center gap-1.5">
							<span class="text-mute">True diameter</span>
							<input
								type="number"
								min="0"
								step="any"
								placeholder="optional"
								value={c.real?.d ?? ''}
								onchange={(e) => {
									const d = +e.currentTarget.value;
									c.real = d > 0 ? { d, unit: c.real?.unit ?? doc.unit } : null;
									if (c.real && !doc.scale?.length) doc.unit = c.real.unit;
									commit();
								}}
								class="w-20 rounded-md border border-line px-1.5 py-0.5 tabular-nums"
							/>
							<select
								value={c.real?.unit ?? doc.unit}
								onchange={(e) => {
									const u = e.currentTarget.value as Unit;
									if (c.real) c.real = { d: c.real.d, unit: u };
									if (!doc.scale?.length) doc.unit = u;
									commit();
								}}
								class="rounded-md border border-line bg-white px-1 py-0.5"
								aria-label="Unit of the true diameter"
							>
								{#each unitNames as u}<option value={u}>{u}</option>{/each}
							</select>
							<InfoHint text="If you know how big the round thing really is, enter its diameter: then the reference sets the scale too, so you need no scale line." />
						</label>
					{/if}
					{#if correctionValid}
						<div class="flex items-center gap-2">
							<span class="text-mute">View</span>
							<div class="flex overflow-hidden rounded-md border border-line">
								{#each [false, true] as c}
									<button
										type="button"
										onclick={() => (showCorrected = c)}
										class="border-r border-line px-2.5 py-1 last:border-r-0 {showCorrected === c ? 'bg-accent text-white' : 'hover:bg-accent-soft hover:text-accent'}"
										>{c ? 'Corrected' : 'Original'}</button
									>
								{/each}
							</div>
						</div>
						{#if showCorrected && !warped}
							<span class="text-amber-700">This browser cannot draw the corrected image (WebGL 2 is off). Values are still corrected.</span>
						{:else if corrected}
							<span class="text-mute">Switch to Original to adjust the green reference shape.</span>
						{/if}
					{/if}
				</section>

				<section class="flex flex-col gap-2">
					<h2 class="flex items-center gap-1.5 font-semibold">
						Measurements
						<span class="ml-auto flex gap-1 font-normal">
							{@render button('+ Distance', () => startMode('distance'), mode === 'distance')}
							{@render button('+ Angle', () => startMode('angle'), mode === 'angle')}
						</span>
					</h2>
					{#each doc.measures as m (m.id)}
						<div
							role="button"
							tabindex="0"
							onclick={() => (selected = m.id)}
							onkeydown={(e) => e.key === 'Enter' && (selected = m.id)}
							class="flex cursor-pointer items-center gap-1.5 rounded-lg border px-2 py-1 {selected === m.id ? 'border-accent bg-accent-soft/50' : 'border-line hover:border-slate-300'}"
						>
							<span class="size-2.5 shrink-0 rounded-full" style="background: {m.color}"></span>
							<input
								value={m.name}
								onchange={(e) => {
									m.name = e.currentTarget.value;
									commit();
								}}
								onkeydown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
								class="min-w-0 flex-1 rounded border border-transparent bg-transparent px-1 py-0.5 hover:border-line focus:border-accent focus:bg-white"
								aria-label="Name"
							/>
							<span class="font-medium whitespace-nowrap tabular-nums">{valueText(m, H, mpu, doc.unit)}</span>
							{@render remove('Delete measurement', () => removeMeasure(m.id))}
						</div>
					{:else}
						<span class="text-mute">None yet.</span>
					{/each}
					{#if distances > 1}
						<div class="flex justify-end gap-1.5 px-2 text-mute tabular-nums">
							Total length <span class="font-medium text-ink">{lengthText(sumLength, mpu, doc.unit)}</span>
						</div>
					{/if}
				</section>

				<section class="flex flex-col gap-2">
					<h2 class="flex items-center gap-1.5 font-semibold">
						Areas
						<span class="ml-auto font-normal">{@render button('+ Area', () => startMode('area'), mode === 'area')}</span>
					</h2>
					{#each doc.shapes as sh (sh.id)}
						<div
							role="button"
							tabindex="0"
							onclick={() => (selected = sh.id)}
							onkeydown={(e) => e.key === 'Enter' && (selected = sh.id)}
							class="flex cursor-pointer flex-col gap-1 rounded-lg border px-2 py-1 {selected === sh.id ? 'border-accent bg-accent-soft/50' : 'border-line hover:border-slate-300'}"
						>
							<div class="flex items-center gap-1.5">
								<span class="shrink-0" style="color: {sh.color}">{@render shapeIcon(sh.kind)}</span>
								<input
									value={sh.name}
									onchange={(e) => {
										sh.name = e.currentTarget.value;
										commit();
									}}
									onkeydown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
									class="min-w-0 flex-1 rounded border border-transparent bg-transparent px-1 py-0.5 hover:border-line focus:border-accent focus:bg-white"
									aria-label="Name"
								/>
								<span class="font-medium whitespace-nowrap tabular-nums">{areaText(shapeArea(H, sh), mpu, doc.unit)}</span>
								{@render remove('Delete area', () => removeShape(sh.id))}
							</div>
							{#if selectedShape?.id === sh.id}
								{@const size = sh.kind === 'polygon' ? null : boxSize(H, sh)}
								<div class="flex flex-wrap gap-x-3 pl-5 text-mute tabular-nums">
									{#if size}<span>{lengthText(size.w, mpu, doc.unit)} × {lengthText(size.h, mpu, doc.unit)}</span>{/if}
									<span>Perimeter {lengthText(shapePerimeter(H, sh), mpu, doc.unit)}</span>
								</div>
							{/if}
						</div>
					{:else}
						<span class="text-mute">None yet. Draw a rectangle, ellipse or polygon.</span>
					{/each}
					{#if doc.shapes.length > 1}
						<div class="flex justify-end gap-1.5 px-2 text-mute tabular-nums">
							Total area <span class="font-medium text-ink">{areaText(sumArea, mpu, doc.unit)}</span>
						</div>
					{/if}
				</section>

				<section class="flex flex-col gap-2">
					<h2 class="flex items-center gap-1.5 font-semibold">
						Counts
						{#if total}<span class="font-normal text-mute">{total} in total</span>{/if}
						<span class="ml-auto font-normal">{@render button('+ Group', () => {
							addGroup();
							mode = 'count';
						})}</span>
					</h2>
					{#each doc.groups as g (g.id)}
						<div
							role="button"
							tabindex="0"
							onclick={() => {
								activeGroup = g.id;
								selected = g.id;
								mode = 'count';
							}}
							onkeydown={(e) => e.key === 'Enter' && (activeGroup = g.id)}
							class="flex cursor-pointer items-center gap-1.5 rounded-lg border px-2 py-1 {activeGroup === g.id && mode === 'count' ? 'border-accent bg-accent-soft/50' : 'border-line hover:border-slate-300'}"
						>
							<label class="relative size-3.5 shrink-0 cursor-pointer overflow-hidden rounded-full" style="background: {g.color}" title="Color">
								<input
									type="color"
									value={g.color}
									onchange={(e) => {
										g.color = e.currentTarget.value;
										commit();
									}}
									class="absolute inset-0 opacity-0"
								/>
							</label>
							<input
								value={g.name}
								onchange={(e) => {
									g.name = e.currentTarget.value;
									commit();
								}}
								onkeydown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
								class="min-w-0 flex-1 rounded border border-transparent bg-transparent px-1 py-0.5 hover:border-line focus:border-accent focus:bg-white"
								aria-label="Group name"
							/>
							<span class="font-medium tabular-nums">{g.pts.length}</span>
							{@render remove('Delete group', () => removeGroup(g.id))}
						</div>
					{:else}
						<span class="text-mute">Add a group, then click each item on the image.</span>
					{/each}
				</section>
			</aside>

			<MeasureCanvas
				bind:this={canvas}
				{picture}
				warped={corrected ? warped : null}
				{corrected}
				bind:doc
				{H}
				{mpu}
				bind:mode
				{areaShape}
				bind:selected
				{activeGroup}
				{names}
				oncommit={commit}
				onscale={focusScale}
			/>
		</div>
	{:else}
		<div class="mx-auto flex w-full max-w-3xl flex-col gap-4 p-6">
			<label
				class="flex cursor-pointer flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-slate-300 bg-white px-8 py-12 text-center hover:border-accent"
			>
				<span class="text-4xl">📐</span>
				<span class="font-medium">{loading ? 'Opening…' : 'Drop an image here, paste one, or click to open'}</span>
				<span class="text-sm text-mute">JPG, PNG, WebP, GIF, AVIF, SVG, TIFF or PDF, or a saved .measure.json. It is processed in your browser and never uploaded.</span>
				<input type="file" accept="{ACCEPT},.json,application/json" class="hidden" onchange={(e) => openAny(e.currentTarget.files?.[0])} />
			</label>
			{#if last}
				{@const l = last}
				<div class="flex items-center gap-3 rounded-2xl border-2 border-slate-200 bg-white px-4 py-3 hover:border-accent">
					<button type="button" class="flex flex-1 flex-col gap-0.5 text-left" onclick={() => open(l.file, l.page, false, l.doc)}>
						<span class="text-sm font-medium">Continue where you left off</span>
						<span class="text-xs text-mute"
							>{l.file.name} · {l.doc.measures.length + l.doc.shapes.length} measurements · {new Date(l.saved).toLocaleString()}</span
						>
					</button>
					<InfoHint text="Your last image and drawing are kept in this browser only, so a reload does not lose them. Use Save to keep a file." />
					<button
						type="button"
						class="text-mute hover:text-red-600"
						aria-label="Forget the last session"
						onclick={() => {
							clearLast();
							last = null;
						}}>✕</button
					>
				</div>
			{/if}
			<button
				type="button"
				onclick={openExample}
				class="flex items-center gap-4 overflow-hidden rounded-2xl border-2 border-slate-200 bg-white text-left hover:border-accent"
			>
				<img src={`data:image/svg+xml,${encodeURIComponent(terraceSvg())}`} alt="" class="h-28 w-44 shrink-0 object-cover" />
				<span class="flex flex-col gap-1 py-3 pr-4">
					<span class="text-sm font-medium">Try the example: a terrace photographed at an angle</span>
					<span class="text-xs text-mute"
						>Tiles are 40 cm squares and the drain cover is round. Correct the tilt with a tile, set the scale with its edge, and count the pots.</span
					>
				</span>
			</button>
		</div>
	{/if}

	{#if dragOver}
		<div
			class="pointer-events-none absolute inset-2 grid place-items-center rounded-2xl border-2 border-dashed border-accent bg-accent-soft/80 text-lg font-medium text-accent"
		>
			Drop to open the image
		</div>
	{/if}
</div>
