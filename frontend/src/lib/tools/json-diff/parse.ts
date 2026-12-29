/**
 * Small JSON parser. Unlike `JSON.parse` it keeps numbers as written (large integers stay
 * exact), keeps duplicate keys for display and reports errors with line and column.
 */

export type JsonNode =
	| { t: 'object'; entries: [string, JsonNode][] }
	| { t: 'array'; items: JsonNode[] }
	| { t: 'string'; v: string }
	| { t: 'number'; raw: string }
	| { t: 'boolean'; v: boolean }
	| { t: 'null' };

export type ParseResult =
	| { ok: true; node: JsonNode; duplicates: string[] }
	| { ok: false; error: string; line: number; column: number };

const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const STRING = /"(?:[^"\\\u0000-\u001f]|\\["\\/bfnrt]|\\u[0-9a-fA-F]{4})*"/y;
const SPACE = /[ \t\n\r]*/y;
const MAX_DEPTH = 500;

export function parseJson(src: string): ParseResult {
	let pos = src.charCodeAt(0) === 0xfeff ? 1 : 0;
	const duplicates = new Set<string>();

	const fail = (message: string): never => {
		throw { message, at: pos };
	};
	const skip = () => {
		SPACE.lastIndex = pos;
		SPACE.exec(src);
		pos = SPACE.lastIndex;
	};
	const token = (re: RegExp): string | null => {
		re.lastIndex = pos;
		const m = re.exec(src);
		if (!m) return null;
		pos = re.lastIndex;
		return m[0];
	};
	const string = (): string => {
		const raw = token(STRING) ?? fail('Invalid or unterminated string');
		return JSON.parse(raw) as string;
	};

	function value(depth: number): JsonNode {
		if (depth > MAX_DEPTH) fail(`Nested deeper than ${MAX_DEPTH} levels`);
		skip();
		const c = src[pos];
		if (c === '{') {
			pos++;
			const entries: [string, JsonNode][] = [];
			const seen = new Set<string>();
			skip();
			if (src[pos] === '}') {
				pos++;
				return { t: 'object', entries };
			}
			for (;;) {
				skip();
				if (src[pos] !== '"') fail('Expected a key in double quotes');
				const key = string();
				if (seen.has(key)) duplicates.add(key);
				seen.add(key);
				skip();
				if (src[pos] !== ':') fail('Expected ":" after the key');
				pos++;
				entries.push([key, value(depth + 1)]);
				skip();
				if (src[pos] === ',') pos++;
				else if (src[pos] === '}') {
					pos++;
					return { t: 'object', entries };
				} else fail('Expected "," or "}"');
			}
		}
		if (c === '[') {
			pos++;
			const items: JsonNode[] = [];
			skip();
			if (src[pos] === ']') {
				pos++;
				return { t: 'array', items };
			}
			for (;;) {
				items.push(value(depth + 1));
				skip();
				if (src[pos] === ',') pos++;
				else if (src[pos] === ']') {
					pos++;
					return { t: 'array', items };
				} else fail('Expected "," or "]"');
			}
		}
		if (c === '"') return { t: 'string', v: string() };
		for (const word of ['true', 'false', 'null']) {
			if (src.startsWith(word, pos)) {
				pos += word.length;
				return word === 'null' ? { t: 'null' } : { t: 'boolean', v: word === 'true' };
			}
		}
		const raw = token(NUMBER);
		if (raw !== null) return { t: 'number', raw };
		return fail(c === undefined ? 'Unexpected end of input' : `Unexpected "${c}"`);
	}

	try {
		const node = value(0);
		skip();
		if (pos < src.length) fail('Unexpected text after the JSON value');
		return { ok: true, node, duplicates: [...duplicates] };
	} catch (e) {
		const { message, at } = e as { message: string; at: number };
		if (at === undefined) throw e;
		const before = src.slice(0, at).split('\n');
		return { ok: false, error: message, line: before.length, column: before[before.length - 1].length + 1 };
	}
}

export function scalarText(node: JsonNode): string {
	switch (node.t) {
		case 'string':
			return JSON.stringify(node.v);
		case 'number':
			return node.raw;
		case 'boolean':
			return String(node.v);
		case 'null':
			return 'null';
		case 'object':
			return node.entries.length ? '{…}' : '{}';
		case 'array':
			return node.items.length ? '[…]' : '[]';
	}
}

/** Pretty (2 spaces) or minified text, keeping key order and number spelling. */
export function formatJson(node: JsonNode, pretty = true, indent = ''): string {
	if (node.t !== 'object' && node.t !== 'array') return scalarText(node);
	const inner = indent + '  ';
	const parts =
		node.t === 'object'
			? node.entries.map(([k, v]) => `${JSON.stringify(k)}${pretty ? ': ' : ':'}${formatJson(v, pretty, inner)}`)
			: node.items.map((v) => formatJson(v, pretty, inner));
	const [open, close] = node.t === 'object' ? ['{', '}'] : ['[', ']'];
	if (!parts.length) return open + close;
	if (!pretty) return open + parts.join(',') + close;
	return `${open}\n${inner}${parts.join(`,\n${inner}`)}\n${indent}${close}`;
}
