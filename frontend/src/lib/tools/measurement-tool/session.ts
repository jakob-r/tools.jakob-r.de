// Keeping work: a JSON file with the image inside, and an automatic copy of the last session
// in this browser's IndexedDB so a reload does not lose it. Nothing leaves the browser.

import { normalizeDoc, type Doc } from './model';

const FORMAT = 'measurement-tool';

export type Session = { doc: Doc; file: File; page: number };

function toBase64(bytes: Uint8Array) {
	let bin = '';
	for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	return btoa(bin);
}

/** Readable JSON with the drawing and the original file (any format, every page) as Base64. */
export async function sessionJson(s: Session) {
	const data = toBase64(new Uint8Array(await s.file.arrayBuffer()));
	return JSON.stringify(
		{ format: FORMAT, version: 1, doc: s.doc, page: s.page, image: { name: s.file.name, type: s.file.type, data } },
		null,
		1
	);
}

/** Whether a picked file looks like a saved session rather than an image. */
export const isSessionFile = (f: File) => f.type === 'application/json' || /\.json$/i.test(f.name);

export async function readSessionFile(f: File): Promise<Session> {
	let o: { format?: unknown; doc?: unknown; page?: unknown; image?: { name?: unknown; type?: unknown; data?: unknown } };
	try {
		o = JSON.parse(await f.text());
	} catch {
		throw new Error(`${f.name} is not valid JSON.`);
	}
	if (o?.format !== FORMAT || typeof o.image?.data !== 'string')
		throw new Error(`${f.name} is not a saved Measurement Tool file.`);
	const bin = atob(o.image.data);
	const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
	const name = typeof o.image.name === 'string' ? o.image.name : 'image';
	const type = typeof o.image.type === 'string' ? o.image.type : '';
	return { doc: normalizeDoc(o.doc), file: new File([bytes], name, { type }), page: Number(o.page) >= 1 ? Number(o.page) : 1 };
}

// --- Last session in IndexedDB -----------------------------------------------------------

const DB = 'measurement-tool';
const STORE = 'session';
const KEY = 'last';

function db(): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const r = indexedDB.open(DB, 1);
		r.onupgradeneeded = () => r.result.createObjectStore(STORE);
		r.onsuccess = () => resolve(r.result);
		r.onerror = () => reject(r.error);
	});
}

async function run<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
	const d = await db();
	try {
		return await new Promise<T>((resolve, reject) => {
			const r = f(d.transaction(STORE, mode).objectStore(STORE));
			r.onsuccess = () => resolve(r.result);
			r.onerror = () => reject(r.error);
		});
	} finally {
		d.close();
	}
}

type Stored = { doc: Doc; file: File; page: number; saved: number };

/** Stores the session; the file is stored once and kept as long as the image stays the same. */
export async function storeLast(s: Session) {
	try {
		await run('readwrite', (st) => st.put({ ...s, saved: Date.now() } satisfies Stored, KEY));
	} catch {
		// Private mode or a full disk: keeping the copy is best effort.
	}
}

export async function loadLast(): Promise<(Session & { saved: number }) | null> {
	try {
		const v = (await run('readonly', (st) => st.get(KEY))) as Stored | undefined;
		if (!v || !(v.file instanceof Blob)) return null;
		const file = v.file instanceof File ? v.file : new File([v.file], 'image');
		return { doc: normalizeDoc(v.doc), file, page: v.page || 1, saved: v.saved };
	} catch {
		return null;
	}
}

export async function clearLast() {
	try {
		await run('readwrite', (st) => st.delete(KEY));
	} catch {
		// Nothing to clear.
	}
}
