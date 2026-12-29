/** Turns a diff tree into aligned rows: line n on the left belongs to line n on the right. */

import { formatPath, type DiffNode, type Kind } from './diff.ts';
import { scalarText, type JsonNode } from './parse.ts';

export type Line = {
	depth: number;
	/** Quoted object key, if any. */
	key?: string;
	text: string;
	type: JsonNode['t'] | 'punct';
};

export type Row = {
	node: DiffNode;
	left?: Line;
	right?: Line;
	status: DiffNode['status'];
	/** Set on the first row of a container that can be folded. */
	fold?: 'open' | 'closed';
	/** Placeholder for this many collapsed siblings. */
	hidden?: number;
	/** First row of a difference (target of next / previous). */
	start?: boolean;
	/** The search matches this node. */
	match?: boolean;
};

export type ViewOptions = {
	sortKeys: boolean;
	onlyDifferences: boolean;
	kind: Kind | null;
	query: string;
	folded: Set<string>;
};

/** Stable across option changes and edits, unlike the node id. */
export const foldKey = (node: DiffNode) => (node.left ? 'l:' : 'r:') + formatPath(node.path);

function matches(node: DiffNode, query: string): boolean {
	const has = (s: string) => s.toLowerCase().includes(query);
	for (const [key, value] of [
		[node.leftKey, node.left],
		[node.rightKey, node.right]
	] as const) {
		if (typeof key === 'string' && has(key)) return true;
		if (value && value.t !== 'object' && value.t !== 'array' && has(scalarText(value))) return true;
	}
	// Paths only when the query looks like one, else every child of a matching key would hit.
	return /[.[]/.test(query) && has(formatPath(node.path)) && !formatPath(node.path.slice(0, -1)).toLowerCase().includes(query);
}

const byKey = <T>(list: T[], key: (item: T) => string) =>
	[...list].sort((a, b) => key(a).localeCompare(key(b)));

type Source = { value: JsonNode; key?: string | number; depth: number };

/** All lines of a subtree that is shown on one side only (or as a whole). */
function plainLines(source: Source, options: ViewOptions, folded: boolean, out: Line[] = []): Line[] {
	const { value, depth } = source;
	const key = typeof source.key === 'string' ? JSON.stringify(source.key) : undefined;
	if (value.t !== 'object' && value.t !== 'array') {
		out.push({ depth, key, text: scalarText(value), type: value.t });
		return out;
	}
	const [open, close] = value.t === 'object' ? ['{', '}'] : ['[', ']'];
	let children: Source[] =
		value.t === 'object'
			? value.entries.map(([k, v]) => ({ value: v, key: k, depth: depth + 1 }))
			: value.items.map((v, i) => ({ value: v, key: i, depth: depth + 1 }));
	if (options.sortKeys && value.t === 'object') children = byKey(children, (c) => String(c.key));
	if (!children.length || folded) {
		out.push({ depth, key, text: scalarText(value), type: 'punct' });
		return out;
	}
	out.push({ depth, key, text: open, type: 'punct' });
	children.forEach((c) => plainLines(c, options, false, out));
	out.push({ depth, text: close, type: 'punct' });
	return out;
}

export function buildRows(root: DiffNode, options: ViewOptions): { rows: Row[]; matchCount: number } {
	const query = options.query.trim().toLowerCase();
	const filtering = query !== '' || options.kind !== null;
	const hit = new Set<number>();
	const keep = new Set<number>();
	let matchCount = 0;

	// `keep`: the node passes the search and kind filter, itself or through a descendant.
	function mark(node: DiffNode, inQuery: boolean, inKind: boolean): boolean {
		const self = query !== '' && matches(node, query);
		if (self) {
			hit.add(node.id);
			matchCount++;
		}
		const q = inQuery || query === '' || self;
		const k = inKind || options.kind === null || node.status === options.kind;
		let any = false;
		node.children?.forEach((c) => (any = mark(c, q && query !== '', k && options.kind !== null) || any));
		// Matches inside an added or removed subtree count for its top node.
		if (!node.children && query !== '' && !self && (!node.left || !node.right)) {
			const value = node.left ?? node.right!;
			if (value.t === 'object' || value.t === 'array') {
				const text = plainLines({ value, depth: 0 }, options, false)
					.map((l) => `${l.key ?? ''} ${l.text}`)
					.join('\n');
				if (text.toLowerCase().includes(query)) {
					hit.add(node.id);
					matchCount++;
					any = true;
				}
			}
		}
		const kept = (q && k) || any;
		if (kept) keep.add(node.id);
		return kept;
	}
	mark(root, false, false);

	const rows: Row[] = [];
	const visible = (n: DiffNode) => (!filtering || keep.has(n.id)) && (!options.onlyDifferences || n.differs || filtering);

	function walk(node: DiffNode, depth: number) {
		const folded = options.folded.has(foldKey(node));
		const match = hit.has(node.id);
		const start = node.status !== 'same' && node.status !== 'ignored';
		const key = (k: string | number | undefined) => (typeof k === 'string' ? JSON.stringify(k) : undefined);

		if (node.children) {
			const value = node.left!;
			const [open, close] = value.t === 'object' ? ['{', '}'] : ['[', ']'];
			const empty = node.children.length === 0;
			const summary = empty ? open + close : `${open}…${close}`;
			const line = (k: string | number | undefined, text: string): Line => ({ depth, key: key(k), text, type: 'punct' });
			const head = empty || folded ? summary : open;
			rows.push({
				node,
				status: node.status,
				left: line(node.leftKey, head),
				right: line(node.rightKey, head),
				fold: empty ? undefined : folded ? 'closed' : 'open',
				start: start || (folded && node.differs),
				match
			});
			if (empty || folded) return;
			let children = node.children;
			if (options.sortKeys && value.t === 'object') children = byKey(children, (c) => String(c.leftKey ?? c.rightKey));
			let skipped = 0;
			const flush = () => {
				if (!skipped) return;
				const gap: Line = { depth: depth + 1, text: `⋯ ${skipped} ${filtering ? 'hidden' : 'unchanged'}`, type: 'punct' };
				rows.push({ node, status: 'same', left: gap, right: gap, hidden: skipped });
				skipped = 0;
			};
			for (const child of children) {
				if (!visible(child)) skipped++;
				else {
					flush();
					walk(child, depth + 1);
				}
			}
			flush();
			const end: Line = { depth, text: close, type: 'punct' };
			rows.push({ node, status: node.status, left: end, right: end });
			return;
		}

		const lines = (value: JsonNode | undefined, k: string | number | undefined) =>
			value ? plainLines({ value, key: k, depth }, options, folded) : [];
		const left = lines(node.left, node.leftKey);
		const right = lines(node.right, node.rightKey);
		const foldable = [node.left, node.right].some(
			(v) => (v?.t === 'object' && v.entries.length > 0) || (v?.t === 'array' && v.items.length > 0)
		);
		for (let i = 0; i < Math.max(left.length, right.length); i++) {
			rows.push({
				node,
				status: node.status,
				left: left[i],
				right: right[i],
				fold: i === 0 && foldable ? (folded ? 'closed' : 'open') : undefined,
				start: i === 0 && start,
				match: i === 0 && match
			});
		}
	}

	if (!filtering || keep.has(root.id)) walk(root, 0);
	return { rows, matchCount };
}
