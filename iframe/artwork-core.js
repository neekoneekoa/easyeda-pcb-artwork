/** Pure raster editing and PCB geometry helpers. Coordinates here use millimetres. */
export const COLORS = ['#10352e', '#26715a', '#dabb69', '#f4f3df'];
export const MIL_PER_MM = 1000 / 25.4;
export const MAX_PRIMITIVES = 6000;

export function quantize(rgba, thresholds = [64, 128, 192]) {
	if (thresholds.length !== 3 || thresholds.some((v, i) => !Number.isFinite(v) || v < 0 || v > 255 || (i && v <= thresholds[i - 1]))) throw new Error('三个分色阈值必须从小到大，范围 0–255。');
	const result = new Uint8Array(rgba.length / 4);
	for (let i = 0; i < result.length; i++) {
		const p = i * 4;
		if (rgba[p + 3] < 128) continue;
		const light = rgba[p] * .2126 + rgba[p + 1] * .7152 + rgba[p + 2] * .0722;
		result[i] = thresholds.filter(t => light >= t).length;
	}
	return result;
}

export function paint(pixels, width, height, x, y, radius, value) {
	for (let yy = Math.max(0, Math.floor(y - radius)); yy <= Math.min(height - 1, Math.ceil(y + radius)); yy++) {
		for (let xx = Math.max(0, Math.floor(x - radius)); xx <= Math.min(width - 1, Math.ceil(x + radius)); xx++) {
			if ((xx - x) ** 2 + (yy - y) ** 2 <= radius ** 2) pixels[yy * width + xx] = value;
		}
	}
}

export function flood(pixels, width, height, x, y, value) {
	const start = y * width + x;
	const previous = pixels[start];
	if (previous === value) return;
	const stack = [start];
	pixels[start] = value;
	while (stack.length) {
		const p = stack.pop();
		const neighbors = [];
		if (p % width) neighbors.push(p - 1);
		if (p % width < width - 1) neighbors.push(p + 1);
		if (p >= width) neighbors.push(p - width);
		if (p < width * (height - 1)) neighbors.push(p + width);
		for (const n of neighbors) if (pixels[n] === previous) { pixels[n] = value; stack.push(n); }
	}
}

export function shade(pixels, width, height, { target, ink, background, style, spacing, thickness, angle = 45 }) {
	if (![spacing, thickness, angle].every(Number.isFinite) || spacing < 2 || thickness < 1 || thickness >= spacing) throw new Error('阴影线宽需要小于间距，且至少一个像素。');
	const result = pixels.slice();
	const a = angle * Math.PI / 180;
	const mod = n => ((n % spacing) + spacing) % spacing;
	for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
		const i = y * width + x;
		if (pixels[i] !== target) continue;
		const u = x * Math.cos(a) + y * Math.sin(a);
		const v = -x * Math.sin(a) + y * Math.cos(a);
		const hit = style === 'dots'
			? (mod(u) - spacing / 2) ** 2 + (mod(v) - spacing / 2) ** 2 <= (thickness / 2) ** 2
			: mod(u) < thickness || (style === 'cross' && mod(v) < thickness);
		result[i] = hit ? ink : background;
	}
	return result;
}

/** Merge identical horizontal runs vertically. No overlap, no enlargement. */
export function rectangles(pixels, width, height, predicate) {
	const result = [];
	let active = new Map();
	for (let y = 0; y < height; y++) {
		const next = new Map();
		for (let x = 0; x < width;) {
			if (!predicate(pixels[y * width + x])) { x++; continue; }
			const start = x++;
			while (x < width && predicate(pixels[y * width + x])) x++;
			const key = `${start}:${x}`;
			const rect = active.get(key) || { x: start, y, w: x - start, h: 0 };
			rect.h++;
			next.set(key, rect);
			active.delete(key);
		}
		result.push(...active.values());
		active = next;
	}
	result.push(...active.values());
	return result;
}

export function validateDesign(design) {
	const { width, height, pixels, mmWidth, holes } = design;
	if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width > 512 || height > 512 || pixels.length !== width * height || Array.from(pixels).some(v => !Number.isInteger(v) || v < 0 || v > 3)) throw new Error('图案像素数据无效（最大 512 × 512）。');
	if (!Number.isFinite(mmWidth) || mmWidth < 1 || mmWidth > 300) throw new Error('宽度范围为 1–300 mm。');
	if (!Array.isArray(holes) || holes.length > 500) throw new Error('孔洞数据无效（最多 500 个）。');
	const mmHeight = mmWidth * height / width;
	for (const h of holes) {
		if (![h.x, h.y, h.d].every(Number.isFinite) || h.d < .3 || h.x - h.d / 2 < 0 || h.y - h.d / 2 < 0 || h.x + h.d / 2 > mmWidth || h.y + h.d / 2 > mmHeight) throw new Error('圆孔直径至少 0.3 mm，且整个孔必须位于图案边界内。');
	}
	return { pitch: mmWidth / width, mmHeight };
}

export function geometry(design, { x = 0, y = 0, angle = 0, minimum = .15 } = {}) {
	const { pitch, mmHeight } = validateDesign(design);
	if (![x, y, angle, minimum].every(Number.isFinite) || minimum <= 0) throw new Error('坐标、旋转或最小特征尺寸无效。');
	if (pitch + 1e-9 < minimum) throw new Error(`像素尺寸 ${pitch.toFixed(3)} mm 小于最小特征 ${minimum} mm，请降低分辨率或增大图案。`);
	const a = angle * Math.PI / 180;
	const place = (px, py) => {
		const dx = px - design.mmWidth / 2;
		const dy = mmHeight / 2 - py;
		return [(x + dx * Math.cos(a) - dy * Math.sin(a)) * MIL_PER_MM, (y + dx * Math.sin(a) + dy * Math.cos(a)) * MIL_PER_MM];
	};
	const items = [];
	for (const [layer, predicate] of [[1, v => v === 1 || v === 2], [5, v => v === 2], [3, v => v === 3]]) {
		for (const r of rectangles(design.pixels, design.width, design.height, predicate)) {
			const points = [[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h]].map(([px, py]) => place(px * pitch, py * pitch));
			items.push({ layer, source: [...points[0], 'L', ...points.slice(1).flat(), ...points[0]] });
		}
	}
	for (const hole of design.holes) {
		if (hole.d < minimum) throw new Error('孔径小于设置的最小特征尺寸。');
		items.push({ layer: 12, source: ['CIRCLE', ...place(hole.x, hole.y), hole.d / 2 * MIL_PER_MM] });
	}
	if (items.length > MAX_PRIMITIVES) throw new Error(`图元数量 ${items.length} 超过 ${MAX_PRIMITIVES}，请降低分辨率或简化图案。`);
	return items;
}
