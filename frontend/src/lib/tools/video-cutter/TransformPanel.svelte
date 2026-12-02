<script lang="ts">
	import InfoHint from '#lib/core/InfoHint.svelte';
	import { explain } from './explain';
	import { rotatedSize, type Crop, type Rotation, type Transform } from './profiles';

	let {
		tf = $bindable(),
		aspect = $bindable(),
		w,
		h
	}: { tf: Transform; aspect: number | null; w: number; h: number } = $props();

	const r = $derived(rotatedSize(w, h, tf.rotate));
	const even = (n: number) => Math.max(0, Math.floor(n / 2) * 2);

	function rotate(by: number) {
		tf.rotate = (((tf.rotate + by) % 360) + 360) % 360 as Rotation;
		tf.crop = null;
	}
	function flipV() {
		// Vertical flip = rotate 180° + horizontal flip.
		tf.rotate = ((tf.rotate + 180) % 360) as Rotation;
		tf.flip = !tf.flip;
		tf.crop = null;
	}

	/** Largest centered crop with the given ratio. */
	function setAspect(a: number | null) {
		aspect = a;
		if (!a) {
			if (!tf.crop) tf.crop = { left: 0, top: 0, width: r.w, height: r.h };
			return;
		}
		let cw = r.w;
		let ch = cw / a;
		if (ch > r.h) (ch = r.h), (cw = ch * a);
		cw = even(cw);
		ch = even(ch);
		tf.crop = { left: even((r.w - cw) / 2), top: even((r.h - ch) / 2), width: cw, height: ch };
	}

	function setField(k: keyof Crop, v: number) {
		const c = { ...(tf.crop ?? { left: 0, top: 0, width: r.w, height: r.h }) };
		c[k] = Math.max(0, Math.round(v || 0));
		c.width = even(Math.min(Math.max(16, c.width), r.w));
		c.height = even(Math.min(Math.max(16, c.height), r.h));
		c.left = even(Math.min(c.left, r.w - c.width));
		c.top = even(Math.min(c.top, r.h - c.height));
		tf.crop = c;
		aspect = null;
	}

	const ratios: [string, number | null][] = [
		['Free', null],
		['16:9', 16 / 9],
		['9:16', 9 / 16],
		['4:3', 4 / 3],
		['1:1', 1],
		['4:5', 4 / 5]
	];
	const btn = 'rounded-md border border-line bg-white px-2 py-1 hover:border-accent hover:text-accent';
	const input = 'w-full rounded-md border border-line bg-white px-1.5 py-1 tabular-nums';
</script>

<div class="flex flex-col gap-3 text-xs">
	<div class="flex flex-col gap-1">
		<span class="flex items-center gap-1.5 text-mute">Rotate & flip <InfoHint text={explain.rotate} /></span>
		<div class="flex flex-wrap gap-1">
			<button type="button" class={btn} onclick={() => rotate(-90)}>⟲ 90°</button>
			<button type="button" class={btn} onclick={() => rotate(90)}>⟳ 90°</button>
			<button type="button" class={btn} onclick={() => ((tf.flip = !tf.flip), (tf.crop = null))}>⇋ Flip horizontal</button>
			<button type="button" class={btn} onclick={flipV}>⇵ Flip vertical</button>
		</div>
	</div>

	<div class="flex flex-col gap-1">
		<span class="flex items-center gap-1.5 text-mute">
			Crop <InfoHint text={explain.crop} />
			{#if tf.crop}
				<button type="button" class="ml-auto text-accent underline" onclick={() => ((tf.crop = null), (aspect = null))}>Remove crop</button>
			{/if}
		</span>
		<div class="flex flex-wrap gap-1">
			{#each ratios as [l, a] (l)}
				<button
					type="button"
					class="rounded-md border px-2 py-1 {tf.crop && aspect === a ? 'border-accent bg-accent-soft text-accent' : 'border-line bg-white hover:border-accent'}"
					onclick={() => setAspect(a)}>{l}</button
				>
			{/each}
		</div>
		{#if tf.crop}
			<div class="mt-1 grid grid-cols-4 gap-1.5">
				{#each [['left', 'X'], ['top', 'Y'], ['width', 'W'], ['height', 'H']] as [k, l] (k)}
					<label class="flex flex-col gap-0.5">
						<span class="text-mute">{l}</span>
						<input
							type="number"
							class={input}
							value={Math.round(tf.crop[k as keyof Crop])}
							onchange={(e) => setField(k as keyof Crop, +e.currentTarget.value)}
						/>
					</label>
				{/each}
			</div>
			<p class="text-mute">Frame {r.w}×{r.h}. Drag the frame or its handles in the preview.</p>
		{/if}
	</div>
</div>
