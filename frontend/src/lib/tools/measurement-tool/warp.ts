import { apply, invert, type Mat3, type Vec } from './geometry';

/** The corrected image: a canvas covering `x0, y0, w, h` in corrected coordinates. */
export type Warped = { canvas: HTMLCanvasElement; x0: number; y0: number; w: number; h: number };

const MAX_OUT = 4096;

const VS = `#version 300 es
in vec2 pos;
out vec2 vPos;
void main() { vPos = pos; gl_Position = vec4(pos * 2.0 - 1.0, 0.0, 1.0); }`;

// For every output pixel, look up where it came from in the source image.
const FS = `#version 300 es
precision highp float;
in vec2 vPos;
uniform sampler2D img;
uniform mat3 inv;
uniform vec4 box;
uniform vec2 size;
out vec4 color;
void main() {
	vec2 q = box.xy + vec2(vPos.x, 1.0 - vPos.y) * box.zw;
	vec3 s = inv * vec3(q, 1.0);
	if (s.z <= 0.0) discard;
	vec2 uv = s.xy / s.z / size;
	if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) discard;
	color = texture(img, uv);
}`;

/**
 * Renders the source image through a perspective correction on the GPU. Keeps one GL context
 * and the uploaded texture, so re-rendering while a corner is dragged stays cheap.
 */
export class Warper {
	private canvas = document.createElement('canvas');
	private gl: WebGL2RenderingContext | null;
	private prog: WebGLProgram | null = null;
	private tex: WebGLTexture | null = null;
	private source: CanvasImageSource | null = null;
	private size = { w: 0, h: 0 };

	constructor() {
		this.gl = this.canvas.getContext('webgl2', { preserveDrawingBuffer: true, premultipliedAlpha: false });
		if (this.gl) this.init(this.gl);
	}

	get ok() {
		return !!this.gl && !!this.prog;
	}

	private init(gl: WebGL2RenderingContext) {
		const sh = (type: number, src: string) => {
			const s = gl.createShader(type)!;
			gl.shaderSource(s, src);
			gl.compileShader(s);
			return s;
		};
		const p = gl.createProgram()!;
		gl.attachShader(p, sh(gl.VERTEX_SHADER, VS));
		gl.attachShader(p, sh(gl.FRAGMENT_SHADER, FS));
		gl.linkProgram(p);
		if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return;
		this.prog = p;
		const buf = gl.createBuffer();
		gl.bindBuffer(gl.ARRAY_BUFFER, buf);
		gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 1]), gl.STATIC_DRAW);
		const loc = gl.getAttribLocation(p, 'pos');
		gl.enableVertexAttribArray(loc);
		gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
	}

	private upload(source: CanvasImageSource, w: number, h: number) {
		const gl = this.gl!;
		if (this.source === source) return;
		this.source = source;
		this.size = { w, h };
		// Larger than the GPU allows: hand it a downscaled copy (sampling coordinates stay in source pixels).
		const max = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
		let img: CanvasImageSource = source;
		if (Math.max(w, h) > max) {
			const k = max / Math.max(w, h);
			const c = document.createElement('canvas');
			c.width = Math.floor(w * k);
			c.height = Math.floor(h * k);
			c.getContext('2d')!.drawImage(source, 0, 0, c.width, c.height);
			img = c;
		}
		if (this.tex) gl.deleteTexture(this.tex);
		this.tex = gl.createTexture();
		gl.bindTexture(gl.TEXTURE_2D, this.tex);
		gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
		gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img as TexImageSource);
		gl.generateMipmap(gl.TEXTURE_2D);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
	}

	render(source: CanvasImageSource, w: number, h: number, H: Mat3, anchor: Vec): Warped | null {
		const gl = this.gl;
		if (!gl || !this.prog) return null;
		const box = warpedBounds(w, h, H, anchor);
		if (!box) return null;
		this.upload(source, w, h);
		const k = Math.min(1, MAX_OUT / Math.max(box.w, box.h));
		this.canvas.width = Math.max(1, Math.round(box.w * k));
		this.canvas.height = Math.max(1, Math.round(box.h * k));
		gl.viewport(0, 0, this.canvas.width, this.canvas.height);
		gl.clearColor(0, 0, 0, 0);
		gl.clear(gl.COLOR_BUFFER_BIT);
		gl.useProgram(this.prog);
		const inv = invert(H);
		// GLSL matrices are column-major: pass the transpose of the row-major inverse.
		gl.uniformMatrix3fv(gl.getUniformLocation(this.prog, 'inv'), true, inv);
		gl.uniform4f(gl.getUniformLocation(this.prog, 'box'), box.x0, box.y0, box.w, box.h);
		gl.uniform2f(gl.getUniformLocation(this.prog, 'size'), this.size.w, this.size.h);
		gl.bindTexture(gl.TEXTURE_2D, this.tex);
		gl.drawArrays(gl.TRIANGLES, 0, 6);
		return { canvas: this.canvas, ...box };
	}
}

/**
 * Bounding box of the image after correction. Under strong perspective the far side of a photo
 * stretches toward the horizon (and whatever is above it is not on the plane anyway), so the
 * image is cut where it would be magnified more than a few times compared to `anchor`, the
 * reference shape, and the box is capped at a few times the image size.
 */
export function warpedBounds(w: number, h: number, H: Mat3, anchor: Vec) {
	const wOf = (p: Vec) => H[6] * p.x + H[7] * p.y + H[8];
	// Linear magnification grows roughly with 1 / w²: 0.4 keeps up to about 6× the reference's.
	const eps = 0.4 * wOf(anchor);
	const rect = [
		{ x: 0, y: 0 },
		{ x: w, y: 0 },
		{ x: w, y: h },
		{ x: 0, y: h }
	];
	const poly: Vec[] = [];
	for (let i = 0; i < 4; i++) {
		const a = rect[i];
		const b = rect[(i + 1) % 4];
		const wa = wOf(a) - eps;
		const wb = wOf(b) - eps;
		if (wa > 0) poly.push(a);
		if (wa > 0 !== wb > 0) {
			const t = wa / (wa - wb);
			poly.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
		}
	}
	const mapped = poly.map((p) => apply(H, p)).filter((p): p is Vec => !!p);
	if (mapped.length < 3) return null;
	let x0 = Math.min(...mapped.map((p) => p.x));
	let y0 = Math.min(...mapped.map((p) => p.y));
	let x1 = Math.max(...mapped.map((p) => p.x));
	let y1 = Math.max(...mapped.map((p) => p.y));
	const c = apply(H, anchor) ?? { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
	const cap = 1.5 * Math.max(w, h);
	x0 = Math.max(x0, c.x - cap);
	y0 = Math.max(y0, c.y - cap);
	x1 = Math.min(x1, c.x + cap);
	y1 = Math.min(y1, c.y + cap);
	if (!(x1 > x0 && y1 > y0)) return null;
	return { x0, y0, w: x1 - x0, h: y1 - y0 };
}
