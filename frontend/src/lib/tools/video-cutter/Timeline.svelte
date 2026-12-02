<script lang="ts">
	import { formatTime } from './profiles';

	let {
		duration,
		time,
		keyframes,
		segments = $bindable(),
		selected = $bindable(),
		editable,
		snap,
		onseek
	}: {
		duration: number;
		time: number;
		keyframes: number[] | null;
		segments: [number, number][];
		selected: number;
		/** false: playhead only (recode mode). */
		editable: boolean;
		/** Lossless mode: segment starts snap to keyframes. */
		snap: ((t: number) => number) | null;
		onseek: (t: number) => void;
	} = $props();

	let el: HTMLDivElement;
	let canvas: HTMLCanvasElement;
	let width = $state(0);

	const x = (t: number) => (duration ? (t / duration) * width : 0);
	const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
	const tAt = (clientX: number) => clamp(((clientX - el.getBoundingClientRect().left) / width) * duration, 0, duration);

	const MIN = 0.05;
	let drag: { kind: 'seek' } | { kind: 'start' | 'end' | 'move'; i: number; t0: number; seg: [number, number] } | null = null;

	function down(e: PointerEvent, kind: 'seek' | 'start' | 'end' | 'move', i = -1) {
		if (e.button !== 0) return;
		e.stopPropagation();
		e.preventDefault();
		el.setPointerCapture(e.pointerId);
		const t = tAt(e.clientX);
		if (kind === 'seek') {
			drag = { kind };
			onseek(t);
			const hit = segments.findIndex(([a, b]) => t >= a && t <= b);
			if (hit >= 0) selected = hit;
		} else {
			drag = { kind, i, t0: t, seg: [...segments[i]] as [number, number] };
			selected = i;
		}
	}

	function move(e: PointerEvent) {
		if (!drag) return;
		const t = tAt(e.clientX);
		if (drag.kind === 'seek') return onseek(t);
		const { i, seg } = drag;
		const lo = i > 0 ? segments[i - 1][1] : 0;
		const hi = i < segments.length - 1 ? segments[i + 1][0] : duration;
		const next = [...segments[i]] as [number, number];
		if (drag.kind === 'start') {
			let v = clamp(t, lo, next[1] - MIN);
			if (snap) v = clamp(snap(v), lo, next[1] - MIN);
			next[0] = v;
			onseek(v);
		} else if (drag.kind === 'end') {
			next[1] = clamp(t, next[0] + MIN, hi);
			onseek(next[1]);
		} else {
			const len = seg[1] - seg[0];
			let a = clamp(seg[0] + t - drag.t0, lo, hi - len);
			if (snap) a = clamp(snap(a), lo, hi - len);
			next[0] = a;
			next[1] = a + len;
		}
		segments[i] = next;
	}

	const steps = [0.1, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600];
	const step = $derived(steps.find((s) => (s * width) / Math.max(duration, 0.001) >= 70) ?? 3600);
	const ticks = $derived(
		duration && width ? Array.from({ length: Math.floor(duration / step) + 1 }, (_, i) => i * step) : []
	);

	$effect(() => {
		if (!canvas || !width) return;
		const dpr = devicePixelRatio || 1;
		canvas.width = Math.round(width * dpr);
		canvas.height = Math.round(10 * dpr);
		const ctx = canvas.getContext('2d')!;
		ctx.scale(dpr, dpr);
		ctx.clearRect(0, 0, width, 10);
		ctx.fillStyle = '#6366f1';
		let last = -1;
		for (const k of keyframes ?? []) {
			const px = Math.round(x(k));
			if (px === last) continue;
			last = px;
			ctx.fillRect(px, 0, 1, 10);
		}
	});
</script>

<div
	bind:this={el}
	bind:clientWidth={width}
	class="relative h-20 cursor-pointer touch-none select-none"
	role="slider"
	tabindex="-1"
	aria-label="Timeline"
	aria-valuemin={0}
	aria-valuemax={duration}
	aria-valuenow={time}
	onpointerdown={(e) => down(e, 'seek')}
	onpointermove={move}
	onpointerup={() => (drag = null)}
	onpointercancel={() => (drag = null)}
>
	<!-- ruler -->
	<div class="absolute inset-x-0 top-0 h-5 border-b border-line">
		{#each ticks as t (t)}
			<div class="absolute top-0 h-full border-l border-slate-300" style:left="{x(t)}px">
				<span class="ml-1 text-[10px] text-mute tabular-nums">{formatTime(t, step < 1)}</span>
			</div>
		{/each}
	</div>

	<!-- track -->
	<div class="absolute inset-x-0 top-7 h-9 rounded bg-slate-200/70">
		{#if editable}
			{#each segments as [a, b], i (i)}
				<div
					class="absolute top-0 h-full rounded border-2 {i === selected
						? 'border-accent bg-accent/25'
						: 'border-indigo-300 bg-accent/15'}"
					style:left="{x(a)}px"
					style:width="{Math.max(2, x(b) - x(a))}px"
					role="presentation"
					onpointerdown={(e) => down(e, 'move', i)}
				>
					<div
						class="absolute inset-y-0 -left-1.5 w-3 cursor-ew-resize rounded-l bg-accent"
						role="presentation"
						title=""
						onpointerdown={(e) => down(e, 'start', i)}
					></div>
					<div
						class="absolute inset-y-0 -right-1.5 w-3 cursor-ew-resize rounded-r bg-accent"
						role="presentation"
						onpointerdown={(e) => down(e, 'end', i)}
					></div>
				</div>
			{/each}
		{/if}
	</div>

	<!-- keyframes -->
	<canvas bind:this={canvas} class="pointer-events-none absolute inset-x-0 top-[68px] h-2.5 w-full opacity-60"></canvas>

	<!-- playhead -->
	<div class="pointer-events-none absolute top-0 bottom-0 w-px bg-red-500" style:left="{x(time)}px">
		<div class="absolute -top-0 -left-1 size-2 rotate-45 bg-red-500"></div>
	</div>
</div>
