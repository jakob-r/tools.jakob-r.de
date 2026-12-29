/** Structural comparison of two parsed documents. Options never modify the documents. */

import { formatJson, type JsonNode } from './parse.ts';

export type Options = {
	ignoreKeyOrder: boolean;
	ignoreArrayOrder: boolean;
	/** Field that identifies objects in arrays, or '' to match by content and position. */
	matchKey: string;
	ignoreValueCase: boolean;
	ignoreKeyCase: boolean;
	/** `updatedAt` (that key anywhere) or a path such as `items[*].etag`. */
	ignorePaths: string[];
};

export const defaultOptions: Options = {
	ignoreKeyOrder: true,
	ignoreArrayOrder: false,
	matchKey: '',
	ignoreValueCase: false,
	ignoreKeyCase: false,
	ignorePaths: []
};

export type Path = (string | number)[];
export type Kind = 'added' | 'removed' | 'changed' | 'type' | 'moved';
export const kinds: Kind[] = ['added', 'removed', 'changed', 'type', 'moved'];

export type DiffNode = {
	id: number;
	/** Path on the left side; on the right side for added nodes. */
	path: Path;
	leftKey?: string | number;
	rightKey?: string | number;
	left?: JsonNode;
	right?: JsonNode;
	status: 'same' | 'ignored' | Kind;
	/** Members of two objects or two arrays. */
	children?: DiffNode[];
	/** True when this node or anything inside it is a difference. */
	differs: boolean;
};

export type DiffResult = {
	root: DiffNode;
	counts: Record<Kind, number>;
	total: number;
	/** Keys that only differ in capitalization within one object (compared exactly). */
	collisions: string[];
};

export function formatPath(path: Path): string {
	let out = '';
	for (const seg of path) {
		if (typeof seg === 'number') out += `[${seg}]`;
		else if (/^[A-Za-z_$][\w$-]*$/.test(seg)) out += out ? `.${seg}` : seg;
		else out += `[${JSON.stringify(seg)}]`;
	}
	return out || '(root)';
}

/** The ignore pattern for a node: its path with every array index as `[*]`. */
export function patternFor(path: Path): string {
	return formatPath(path).replace(/\[\d+\]/g, '[*]');
}

function segments(pattern: string): string[] {
	const out: string[] = [];
	for (const m of pattern.matchAll(/\[("(?:\\.|[^"\\])*")\]|\[(\*|\d+)\]|([^.[\]]+)/g)) {
		if (m[1]) {
			try {
				out.push(JSON.parse(m[1]));
			} catch {
				out.push(m[1]);
			}
		} else out.push(m[2] ?? m[3]);
	}
	return out;
}

function ignoreMatcher(options: Options): (path: Path) => boolean {
	const fold = (s: string) => (options.ignoreKeyCase ? s.toLowerCase() : s);
	const patterns = options.ignorePaths.map((p) => {
		const segs = segments(p.trim()).map(fold);
		return { segs, anywhere: segs.length === 1 && !p.trim().startsWith('[') };
	});
	return (path) =>
		path.length > 0 &&
		patterns.some(({ segs, anywhere }) => {
			if (anywhere) return segs[0] === fold(String(path[path.length - 1]));
			return (
				segs.length === path.length && segs.every((s, i) => s === '*' || s === fold(String(path[i])))
			);
		});
}

/** `1`, `1.0` and `10e-1` are equal; large integers are compared digit by digit. */
function canonicalNumber(raw: string): string {
	const m = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(raw)!;
	let digits = (m[2] + (m[3] ?? '')).replace(/^0+/, '');
	if (!digits) return '0';
	let exp = Number(m[4] ?? 0) - (m[3]?.length ?? 0);
	const trimmed = digits.replace(/0+$/, '');
	exp += digits.length - trimmed.length;
	digits = trimmed;
	return `${m[1]}${digits}e${exp}`;
}

/** Longest common subsequence of two string lists as index pairs. */
function lcs(a: string[], b: string[]): [number, number][] {
	const pairs: [number, number][] = [];
	let start = 0;
	while (start < a.length && start < b.length && a[start] === b[start]) pairs.push([start, start++]);
	let endA = a.length;
	let endB = b.length;
	const tail: [number, number][] = [];
	while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) tail.push([--endA, --endB]);
	const n = endA - start;
	const m = endB - start;
	// Quadratic table; skip the exact alignment for huge changed regions.
	if (n && m && n * m <= 4_000_000) {
		const table = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
		for (let i = n - 1; i >= 0; i--)
			for (let j = m - 1; j >= 0; j--)
				table[i][j] =
					a[start + i] === b[start + j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
		for (let i = 0, j = 0; i < n && j < m; ) {
			if (a[start + i] === b[start + j]) pairs.push([start + i++, start + j++]);
			else if (table[i + 1][j] >= table[i][j + 1]) i++;
			else j++;
		}
	}
	return pairs.concat(tail.reverse());
}

/** Indices (into `seq`) of one longest increasing subsequence. */
function increasing(seq: number[]): Set<number> {
	const tails: number[] = [];
	const prev: number[] = [];
	seq.forEach((v, i) => {
		let lo = 0;
		let hi = tails.length;
		while (lo < hi) {
			const mid = (lo + hi) >> 1;
			if (seq[tails[mid]] < v) lo = mid + 1;
			else hi = mid;
		}
		prev[i] = lo ? tails[lo - 1] : -1;
		tails[lo] = i;
	});
	const out = new Set<number>();
	for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = prev[i]) out.add(i);
	return out;
}

/** Value of the match field of an array item, if it has a scalar one. */
function idOf(node: JsonNode, field: string, options: Options): string | null {
	if (node.t !== 'object') return null;
	const fold = (s: string) => (options.ignoreKeyCase ? s.toLowerCase() : s);
	const hit = node.entries.findLast(([k]) => fold(k) === fold(field))?.[1];
	if (hit?.t === 'string') return 's' + (options.ignoreValueCase ? hit.v.toLowerCase() : hit.v);
	if (hit?.t === 'number') return 'n' + canonicalNumber(hit.raw);
	return null;
}

/** Fields that uniquely identify the objects of at least one array present in the documents. */
export function suggestMatchKeys(...docs: JsonNode[]): string[] {
	const score = new Map<string, number>();
	const visit = (node: JsonNode) => {
		if (node.t === 'object') node.entries.forEach(([, v]) => visit(v));
		if (node.t !== 'array') return;
		node.items.forEach(visit);
		if (node.items.length < 2 || node.items.some((i) => i.t !== 'object')) return;
		const first = node.items[0] as Extract<JsonNode, { t: 'object' }>;
		for (const [field] of first.entries) {
			const ids = node.items.map((i) => idOf(i, field, defaultOptions));
			if (ids.every((id) => id !== null) && new Set(ids).size === ids.length)
				score.set(field, (score.get(field) ?? 0) + 1);
		}
	};
	docs.forEach(visit);
	const rank = (k: string) =>
		/^(id|_id|uuid|guid)$/i.test(k) ? 0 : /(id|key)$/i.test(k) ? 1 : /^(name|slug|code)$/i.test(k) ? 2 : 3;
	return [...score.keys()].sort((a, b) => rank(a) - rank(b) || score.get(b)! - score.get(a)!).slice(0, 8);
}

export function diffJson(a: JsonNode, b: JsonNode, options: Options): DiffResult {
	const ignored = ignoreMatcher(options);
	const collisions = new Set<string>();
	const memo = new WeakMap<JsonNode, string>();
	let nextId = 0;

	const foldValue = (s: string) => (options.ignoreValueCase ? s.toLowerCase() : s);

	/** Object members by comparison key; keys that collide when folded stay exact. */
	function members(node: Extract<JsonNode, { t: 'object' }>): Map<string, [string, JsonNode]> {
		const exact = new Map(node.entries.map(([k, v]) => [k, v]));
		const count = new Map<string, number>();
		if (options.ignoreKeyCase)
			for (const k of exact.keys()) count.set(k.toLowerCase(), (count.get(k.toLowerCase()) ?? 0) + 1);
		const out = new Map<string, [string, JsonNode]>();
		for (const [k, v] of exact) {
			let id = k;
			if (options.ignoreKeyCase) {
				if (count.get(k.toLowerCase())! > 1) collisions.add(k);
				else id = k.toLowerCase();
			}
			out.set(id, [k, v]);
		}
		return out;
	}

	/** Equal strings mean "no difference" under the current options. */
	function signature(node: JsonNode, path: Path): string {
		const known = memo.get(node);
		if (known !== undefined) return known;
		let out: string;
		if (node.t === 'object') {
			const parts: string[] = [];
			for (const [id, [key, value]] of members(node)) {
				const p = [...path, key];
				if (!ignored(p)) parts.push(`${JSON.stringify(id)}:${signature(value, p)}`);
			}
			if (options.ignoreKeyOrder) parts.sort();
			out = `{${parts.join(',')}}`;
		} else if (node.t === 'array') {
			const parts: string[] = [];
			node.items.forEach((value, i) => {
				const p = [...path, i];
				if (!ignored(p)) parts.push(signature(value, p));
			});
			if (options.ignoreArrayOrder) parts.sort();
			out = `[${parts.join(',')}]`;
		} else if (node.t === 'string') out = JSON.stringify(foldValue(node.v));
		else if (node.t === 'number') out = canonicalNumber(node.raw);
		else if (node.t === 'boolean') out = String(node.v);
		else out = 'null';
		memo.set(node, out);
		return out;
	}

	function oneSided(side: 'left' | 'right', node: JsonNode, key: string | number, path: Path): DiffNode {
		const skip = ignored(path);
		return {
			id: nextId++,
			path,
			...(side === 'left' ? { left: node, leftKey: key } : { right: node, rightKey: key }),
			status: skip ? 'ignored' : side === 'left' ? 'removed' : 'added',
			differs: !skip
		};
	}

	function compare(left: JsonNode, right: JsonNode, path: Path, rightPath: Path): DiffNode {
		const base = { id: nextId++, path, left, right, leftKey: path.at(-1), rightKey: rightPath.at(-1) };
		if (ignored(path)) return { ...base, status: 'ignored', differs: false };
		if (left.t === 'object' && right.t === 'object') return withChildren(base, objects(left, right, path, rightPath));
		if (left.t === 'array' && right.t === 'array') return withChildren(base, arrays(left, right, path, rightPath));
		if (left.t !== right.t) return { ...base, status: 'type', differs: true };
		const same = signature(left, path) === signature(right, rightPath);
		return { ...base, status: same ? 'same' : 'changed', differs: !same };
	}

	function withChildren(base: Omit<DiffNode, 'status' | 'differs'>, children: DiffNode[]): DiffNode {
		return { ...base, status: 'same', children, differs: children.some((c) => c.differs) };
	}

	function objects(
		left: Extract<JsonNode, { t: 'object' }>,
		right: Extract<JsonNode, { t: 'object' }>,
		path: Path,
		rightPath: Path
	): DiffNode[] {
		const l = members(left);
		const r = members(right);
		let moved = new Set<string>();
		if (!options.ignoreKeyOrder) {
			const common = [...l.keys()].filter((k) => r.has(k));
			const order = [...r.keys()].filter((k) => l.has(k));
			const kept = new Set(lcs(common, order).map(([i]) => common[i]));
			moved = new Set(common.filter((k) => !kept.has(k)));
		}
		const out: DiffNode[] = [];
		const rightOnly = [...r.keys()].filter((k) => !l.has(k));
		for (const [id, [key, value]] of l) {
			const other = r.get(id);
			if (!other) {
				out.push(oneSided('left', value, key, [...path, key]));
				continue;
			}
			const node = compare(value, other[1], [...path, key], [...rightPath, other[0]]);
			if (moved.has(id) && node.status === 'same') {
				node.status = 'moved';
				node.differs = true;
			}
			out.push(node);
		}
		for (const id of rightOnly) {
			const [key, value] = r.get(id)!;
			out.push(oneSided('right', value, key, [...rightPath, key]));
		}
		return out;
	}

	function arrays(
		left: Extract<JsonNode, { t: 'array' }>,
		right: Extract<JsonNode, { t: 'array' }>,
		path: Path,
		rightPath: Path
	): DiffNode[] {
		const l = left.items;
		const r = right.items;
		const sigL = l.map((n, i) => signature(n, [...path, i]));
		const sigR = r.map((n, i) => signature(n, [...rightPath, i]));
		const match = new Map<number, number>();
		const used = new Set<number>();
		const pair = (i: number, j: number) => {
			match.set(i, j);
			used.add(j);
		};

		const field = options.matchKey;
		const idsL = field ? l.map((n) => idOf(n, field, options)) : [];
		const idsR = field ? r.map((n) => idOf(n, field, options)) : [];
		const keyed = field !== '' && idsL.some((id) => id !== null) && idsR.some((id) => id !== null);

		/** Pair up equal items regardless of position (duplicates in order of appearance). */
		const pairEqual = (from: string[], to: (string | null)[]) => {
			const free = new Map<string, number[]>();
			to.forEach((s, j) => {
				if (s !== null && !used.has(j)) free.set(s, [...(free.get(s) ?? []), j]);
			});
			from.forEach((s, i) => {
				if (match.has(i) || s === null) return;
				const j = free.get(s)?.shift();
				if (j !== undefined) pair(i, j);
			});
		};

		if (keyed) {
			pairEqual(idsL as string[], idsR);
			// Items without the field can only be matched by content.
			pairEqual(
				sigL.map((s, i) => (idsL[i] === null ? s : `\u0000${i}`)),
				sigR.map((s, j) => (idsR[j] === null ? s : null))
			);
		} else if (options.ignoreArrayOrder) {
			pairEqual(sigL, sigR);
			// Leftovers: pair the most similar objects / same-typed values, so edits show as edits.
			const restL = l.map((_, i) => i).filter((i) => !match.has(i));
			const restR = r.map((_, j) => j).filter((j) => !used.has(j));
			if (restL.length * restR.length <= 250_000) {
				const fields = (n: JsonNode, p: Path) =>
					n.t === 'object' ? new Set(n.entries.map(([k, v]) => `${k}:${signature(v, [...p, k])}`)) : null;
				const setsR = new Map(restR.map((j) => [j, fields(r[j], [...rightPath, j])]));
				const candidates: [number, number, number][] = [];
				for (const i of restL) {
					const own = fields(l[i], [...path, i]);
					for (const j of restR) {
						if (l[i].t !== r[j].t) continue;
						const other = setsR.get(j);
						const score = own && other ? [...own].filter((f) => other.has(f)).length : 0;
						if (!own || score > 0) candidates.push([score, i, j]);
					}
				}
				candidates.sort((x, y) => y[0] - x[0] || x[1] - y[1] || x[2] - y[2]);
				for (const [, i, j] of candidates) if (!match.has(i) && !used.has(j)) pair(i, j);
			}
		} else {
			const anchors = lcs(sigL, sigR);
			anchors.forEach(([i, j]) => pair(i, j));
			// Between two equal anchors, pair what is left position by position.
			let i = 0;
			let j = 0;
			for (const [ai, aj] of [...anchors, [l.length, r.length] as [number, number]]) {
				while (i < ai && j < aj) {
					if (l[i].t === r[j].t) pair(i++, j++);
					else if (ai - i > aj - j) i++;
					else j++;
				}
				i = ai + 1;
				j = aj + 1;
			}
		}

		const matched = [...match.keys()].sort((x, y) => x - y);
		let moved = new Set<number>();
		if (keyed && !options.ignoreArrayOrder) {
			const stay = increasing(matched.map((i) => match.get(i)!));
			moved = new Set(matched.filter((_, n) => !stay.has(n)));
		}

		// Left order; right-only items follow their predecessor on the right.
		const extra = new Map<number, number[]>();
		let after = -1;
		const owner = new Map([...match].map(([i, j]) => [j, i]));
		r.forEach((_, j) => {
			const i = owner.get(j);
			if (i === undefined) extra.set(after, [...(extra.get(after) ?? []), j]);
			else if (!moved.has(i)) after = i;
		});
		const out: DiffNode[] = [];
		const added = (at: number) => {
			for (const j of extra.get(at) ?? []) out.push(oneSided('right', r[j], j, [...rightPath, j]));
		};
		added(-1);
		l.forEach((item, i) => {
			const j = match.get(i);
			if (j === undefined) out.push(oneSided('left', item, i, [...path, i]));
			else {
				const node = compare(item, r[j], [...path, i], [...rightPath, j]);
				if (moved.has(i) && node.status === 'same') {
					node.status = 'moved';
					node.differs = true;
				}
				out.push(node);
			}
			added(i);
		});
		return out;
	}

	const root = compare(a, b, [], []);
	const counts: Record<Kind, number> = { added: 0, removed: 0, changed: 0, type: 0, moved: 0 };
	const count = (node: DiffNode) => {
		if (node.status !== 'same' && node.status !== 'ignored') counts[node.status]++;
		node.children?.forEach(count);
	};
	count(root);
	return {
		root,
		counts,
		total: kinds.reduce((sum, k) => sum + counts[k], 0),
		collisions: [...collisions]
	};
}

const clip = (s: string) => (s.length > 200 ? `${s.slice(0, 200)}…` : s);
const code = (node: JsonNode) => {
	const s = clip(formatJson(node, false));
	const fence = s.includes('`') ? '``' : '`';
	return fence === '`' ? `\`${s}\`` : `\`\` ${s} \`\``;
};

/** Readable Markdown list of all differences. */
export function markdownReport(result: DiffResult, options: Options): string {
	const lines = ['# JSON differences', ''];
	const used = [
		options.ignoreKeyOrder && 'key order ignored',
		options.ignoreArrayOrder && 'array order ignored',
		options.matchKey && `array items matched by \`${options.matchKey}\``,
		options.ignoreValueCase && 'capitalization of values ignored',
		options.ignoreKeyCase && 'capitalization of keys ignored',
		options.ignorePaths.length && `ignored: ${options.ignorePaths.map((p) => `\`${p}\``).join(', ')}`
	].filter(Boolean);
	if (used.length) lines.push(`Options: ${used.join('; ')}.`, '');
	if (!result.total) return [...lines, 'No differences.', ''].join('\n');
	const visit = (n: DiffNode) => {
		const at = `\`${formatPath(n.path)}\``;
		if (n.status === 'added') lines.push(`- **added** ${at}: ${code(n.right!)}`);
		else if (n.status === 'removed') lines.push(`- **removed** ${at}: ${code(n.left!)}`);
		else if (n.status === 'changed') lines.push(`- **changed** ${at}: ${code(n.left!)} → ${code(n.right!)}`);
		else if (n.status === 'type') lines.push(`- **type changed** ${at}: ${code(n.left!)} → ${code(n.right!)}`);
		else if (n.status === 'moved')
			lines.push(
				typeof n.leftKey === 'number'
					? `- **moved** ${at}: position ${n.leftKey} → ${n.rightKey}`
					: `- **moved** ${at}: different key position`
			);
		n.children?.forEach(visit);
	};
	visit(result.root);
	return lines.join('\n') + '\n';
}
