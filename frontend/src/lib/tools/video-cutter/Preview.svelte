<script lang="ts">
	import { rotatedSize, type Crop, type Transform } from './profiles';

	let {
		url,
		w,
		h,
		tf,
		cropping,
		aspect,
		oncrop,
		video = $bindable(),
		time = $bindable(),
		paused = $bindable()
	}: {
		url: string;
		/** Display size of the source (natural rotation applied). */
		w: number;
		h: number;
		tf: Transform;
		/** Show the crop frame. */
		cropping: boolean;
		/** Locked width/height ratio for the crop frame, or null. */
		aspect: number | null;
		oncrop: (c: Crop) => void;
		video?: HTMLVideoElement;
		time: number;
		paused: boolean;
	} = $props();

	let boxW = $state(0);
	let boxH = $state(0);
	let failed = $state(false);

	const r = $derived(rotatedSize(w, h, tf.rotate));
	const scale = $derived(r.w && r.h ? Math.min(boxW / r.w, boxH / r.h) : 0);
	const stageW = $derived(r.w * scale);
	const stageH = $derived(r.h * scale);
	const sideways = $derived(tf.rotate % 180 !== 0);
	const vw = $derived(sideways ? stageH : stageW);
	const vh = $derived(sideways ? stageW : stageH);
	const crop = $derived(tf.crop ?? { left: 0, top: 0, width: r.w, height: r.h });

	$effect(() => {
		void url;
		failed = false;
	});

	type Handle = 'move' | 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
	let drag: { h: Handle; x: number; y: number; c: Crop } | null = null;

	function down(e: PointerEvent, h: Handle) {
		e.stopPropagation();
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
		drag = { h, x: e.clientX, y: e.clientY, c: { ...crop } };
	}

	function move(e: PointerEvent) {
		if (!drag) return;
		const dx = (e.clientX - drag.x) / scale;
		const dy = (e.clientY - drag.y) / scale;
		const c = drag.c;
		let { left, top, width, height } = c;
		const right = c.left + c.width;
		const bottom = c.top + c.height;
		const minSize = 16;
		if (drag.h === 'move') {
			left = Math.min(Math.max(0, c.left + dx), r.w - c.width);
			top = Math.min(Math.max(0, c.top + dy), r.h - c.height);
		} else {
			if (drag.h.includes('w')) left = Math.min(Math.max(0, c.left + dx), right - minSize);
			if (drag.h.includes('e')) width = Math.min(Math.max(minSize, c.width + dx), r.w - c.left);
			if (drag.h.includes('n')) top = Math.min(Math.max(0, c.top + dy), bottom - minSize);
			if (drag.h.includes('s')) height = Math.min(Math.max(minSize, c.height + dy), r.h - c.top);
			if (drag.h.includes('w')) width = right - left;
			if (drag.h.includes('n')) height = bottom - top;
			if (aspect) {
				// Follow the dragged axis; the other side keeps the ratio and stays inside the frame.
				const horizontal = drag.h === 'e' || drag.h === 'w' || (drag.h.length === 2 && Math.abs(dx) >= Math.abs(dy));
				if (horizontal) height = width / aspect;
				else width = height * aspect;
				const maxH = drag.h.includes('n') ? bottom : r.h - top;
				const maxW = drag.h.includes('w') ? right : r.w - left;
				if (height > maxH) (height = maxH), (width = height * aspect);
				if (width > maxW) (width = maxW), (height = width / aspect);
				if (drag.h.includes('n')) top = bottom - height;
				if (drag.h.includes('w')) left = right - width;
			}
		}
		oncrop({ left, top, width, height });
	}

	const handles: { h: Handle; cls: string }[] = [
		{ h: 'nw', cls: '-left-1.5 -top-1.5 cursor-nwse-resize' },
		{ h: 'ne', cls: '-right-1.5 -top-1.5 cursor-nesw-resize' },
		{ h: 'sw', cls: '-left-1.5 -bottom-1.5 cursor-nesw-resize' },
		{ h: 'se', cls: '-right-1.5 -bottom-1.5 cursor-nwse-resize' },
		{ h: 'n', cls: 'left-1/2 -top-1.5 -ml-1.5 cursor-ns-resize' },
		{ h: 's', cls: 'left-1/2 -bottom-1.5 -ml-1.5 cursor-ns-resize' },
		{ h: 'w', cls: 'top-1/2 -left-1.5 -mt-1.5 cursor-ew-resize' },
		{ h: 'e', cls: 'top-1/2 -right-1.5 -mt-1.5 cursor-ew-resize' }
	];
</script>

<div bind:clientWidth={boxW} bind:clientHeight={boxH} class="relative grid h-full w-full place-items-center overflow-hidden">
	<div class="relative overflow-hidden bg-black" style:width="{stageW}px" style:height="{stageH}px">
		<!-- svelte-ignore a11y_media_has_caption -->
		<video
			bind:this={video}
			bind:currentTime={time}
			bind:paused
			src={url}
			preload="auto"
			playsinline
			class="absolute max-w-none"
			style:width="{vw}px"
			style:height="{vh}px"
			style:left="{(stageW - vw) / 2}px"
			style:top="{(stageH - vh) / 2}px"
			style:transform="scaleX({tf.flip ? -1 : 1}) rotate({tf.rotate}deg)"
			onerror={() => (failed = true)}
		></video>

		{#if cropping}
			<div
				class="absolute cursor-move border border-white outline outline-1 outline-black/40"
				style:left="{crop.left * scale}px"
				style:top="{crop.top * scale}px"
				style:width="{crop.width * scale}px"
				style:height="{crop.height * scale}px"
				style:box-shadow="0 0 0 9999px rgb(0 0 0 / 0.55)"
				role="presentation"
				onpointerdown={(e) => down(e, 'move')}
				onpointermove={move}
				onpointerup={() => (drag = null)}
			>
				<div class="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">
					{#each Array(9) as _, i (i)}<div class="border border-white/20"></div>{/each}
				</div>
				{#each handles as hd (hd.h)}
					<div
						class="absolute size-3 rounded-sm border border-slate-700 bg-white {hd.cls}"
						role="presentation"
						onpointerdown={(e) => down(e, hd.h)}
						onpointermove={move}
						onpointerup={() => (drag = null)}
					></div>
				{/each}
			</div>
		{/if}
	</div>
	{#if failed}
		<div class="absolute inset-x-6 top-1/2 -translate-y-1/2 rounded-lg bg-white/90 p-3 text-center text-xs text-mute">
			This browser can't play this file's codec, so there is no preview. The timeline and exports still work.
		</div>
	{/if}
</div>
