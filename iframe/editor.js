import { COLORS, quantize, paint, flood, shade, validateDesign, geometry } from './artwork-core.js';

const $ = id => document.getElementById(id);
const number = id => Number($(id).value);
const canvas = $('canvas');
const ctx = canvas.getContext('2d');
let design = { width: 128, height: 128, pixels: new Uint8Array(128 * 128), holes: [], mmWidth: 40 };
let source;
let colors = [...COLORS];
let history = [];
let future = [];
let tool = 'brush';
let drawing = false;
let previous;
let busy = false;
let cancelled = false;
const RECORD_KEY = 'pcb-artwork-batch-v2';
let batch;
try { batch = JSON.parse(localStorage.getItem(RECORD_KEY) || 'null'); } catch { /* No recoverable record. */ }

function message(text) { $('status').textContent = text; }
function snapshot() { return { ...design, pixels: design.pixels.slice(), holes: design.holes.map(h => ({ ...h })) }; }
function checkpoint() { history.push(snapshot()); if (history.length > 30) history.shift(); future = []; }
function persist() {
	localStorage.setItem(RECORD_KEY, JSON.stringify(batch));
}
function render() {
	canvas.width = design.width;
	canvas.height = design.height;
	const image = ctx.createImageData(design.width, design.height);
	const view = $('view').value;
	for (let i = 0; i < design.pixels.length; i++) {
		const v = design.pixels[i];
		let color = colors[v];
		if (view === 'copper') color = v === 1 || v === 2 ? '#f2c56b' : '#12202a';
		if (view === 'mask') color = v === 2 ? '#d98ce5' : '#12202a';
		if (view === 'silk') color = v === 3 ? '#ffffff' : '#12202a';
		const rgb = color.match(/\w\w/g).map(c => parseInt(c, 16));
		image.data.set([...rgb, 255], i * 4);
	}
	ctx.putImageData(image, 0, 0);
	if (view === 'original' && source) ctx.drawImage(source, 0, 0, design.width, design.height);
	if (view !== 'original') {
		ctx.globalCompositeOperation = 'destination-out';
		for (const h of design.holes) { ctx.beginPath(); ctx.arc(h.x / design.mmWidth * design.width, h.y / design.mmWidth * design.width, h.d / design.mmWidth * design.width / 2, 0, Math.PI * 2); ctx.fill(); }
		ctx.globalCompositeOperation = 'source-over';
	}
	const fit = Math.max(1, Math.min(650, $('viewport').clientWidth - 30) / design.width);
	canvas.style.width = `${design.width * fit * number('zoom')}px`;
	canvas.style.height = `${design.height * fit * number('zoom')}px`;
	$('stats').textContent = `${design.width} × ${design.height} px · ${design.mmWidth.toFixed(2)} × ${(design.mmWidth * design.height / design.width).toFixed(2)} mm · ${(design.mmWidth / design.width).toFixed(3)} mm/px · ${design.holes.length} 个圆孔`;
	$('undo').disabled = busy || !history.length;
	$('redo').disabled = busy || !future.length;
	$('write').disabled = busy;
	$('remove').disabled = busy || !batch?.ids?.length;
}
function guard(action) { try { action(); } catch (e) { message(e.message); } }
function editable() {
	if (busy) throw new Error('正在写入，请等待完成或停止。');
	if ($('view').value !== 'art') throw new Error('请切回「工艺近似效果」再编辑。');
}
function transformSource() {
	if (!source) throw new Error('请先导入图片。');
	const scale = number('resolution') / Math.max(source.width, source.height);
	const w = Math.max(1, Math.round(source.width * scale));
	const h = Math.max(1, Math.round(source.height * scale));
	const temp = document.createElement('canvas'); temp.width = w; temp.height = h;
	const c = temp.getContext('2d'); c.drawImage(source, 0, 0, w, h);
	const pixels = quantize(c.getImageData(0, 0, w, h).data, [number('t0'), number('t1'), number('t2')]);
	checkpoint(); design = { ...design, width: w, height: h, pixels, holes: [] }; render();
	message('已按明暗分为四种工艺，可用画笔修正，或应用斜线／网点。');
}
$('image').addEventListener('change', async e => {
	if (busy || !e.target.files[0]) return;
	try {
		const file = e.target.files[0];
		if (file.size > 20 * 1024 * 1024) throw new Error('图片请控制在 20 MB 内。');
		const loaded = await createImageBitmap(file);
		if (loaded.width * loaded.height > 40000000) { loaded.close(); throw new Error('原图请控制在 4000 万像素内。'); }
		source?.close(); source = loaded; transformSource();
	} catch (error) { message(error.message); }
});
$('quantize').onclick = () => guard(() => { if (!busy) transformSource(); });
$('blank').onclick = () => guard(() => { editable(); checkpoint(); design = { ...design, pixels: new Uint8Array(design.width * design.height), holes: [] }; render(); message('已新建空白画布。'); });
for (const button of document.querySelectorAll('[data-tool]')) button.onclick = () => {
	tool = button.dataset.tool;
	for (const b of document.querySelectorAll('[data-tool]')) b.classList.toggle('active', b === button);
};
function position(event) {
	const r = canvas.getBoundingClientRect();
	return { x: Math.max(0, Math.min(design.width - 1, (event.clientX - r.left) / r.width * design.width)), y: Math.max(0, Math.min(design.height - 1, (event.clientY - r.top) / r.height * design.height)) };
}
function stroke(p) {
	const radius = number('brush') / 2;
	if (!Number.isFinite(radius) || radius < .5 || radius > 50) throw new Error('笔刷直径范围为 1–100 像素。');
	const from = previous || p;
	const steps = Math.max(1, Math.ceil(Math.hypot(p.x - from.x, p.y - from.y) * 2));
	for (let i = 0; i <= steps; i++) paint(design.pixels, design.width, design.height, from.x + (p.x - from.x) * i / steps, from.y + (p.y - from.y) * i / steps, radius, tool === 'erase' ? 0 : number('ink'));
	previous = p; render();
}
canvas.addEventListener('pointerdown', e => guard(() => {
	if (e.button !== 0) return;
	editable(); const p = position(e); checkpoint();
	if (tool === 'fill') flood(design.pixels, design.width, design.height, Math.floor(p.x), Math.floor(p.y), number('ink'));
	else if (tool === 'hole') {
		const h = { x: p.x / design.width * design.mmWidth, y: p.y / design.width * design.mmWidth, d: number('holeDiameter') };
		validateDesign({ ...design, holes: [...design.holes, h] }); design.holes.push(h);
	} else if (tool === 'removeHole') {
		const x = p.x / design.width * design.mmWidth; const y = p.y / design.width * design.mmWidth;
		const index = design.holes.findLastIndex(h => Math.hypot(h.x - x, h.y - y) <= h.d / 2);
		if (index >= 0) design.holes.splice(index, 1);
	} else { drawing = true; previous = undefined; canvas.setPointerCapture(e.pointerId); stroke(p); }
	render();
}));
canvas.addEventListener('pointermove', e => guard(() => { if (drawing) stroke(position(e)); }));
function finishStroke() { drawing = false; previous = undefined; }
canvas.addEventListener('pointerup', finishStroke); canvas.addEventListener('pointercancel', finishStroke); canvas.addEventListener('lostpointercapture', finishStroke);
$('undo').onclick = () => { if (busy || !history.length) return; future.push(snapshot()); design = history.pop(); $('mmWidth').value = design.mmWidth; render(); };
$('redo').onclick = () => { if (busy || !future.length) return; history.push(snapshot()); design = future.pop(); $('mmWidth').value = design.mmWidth; render(); };
$('shade').onclick = () => guard(() => {
	editable(); const result = shade(design.pixels, design.width, design.height, { target: number('shadeTarget'), ink: number('shadeInk'), background: number('shadeBackground'), style: $('shadeStyle').value, spacing: number('spacing'), thickness: number('thickness'), angle: number('shadeAngle') });
	checkpoint(); design.pixels = result; render(); message('阴影已应用，可撤销。像素尺寸与纹理间距会影响实物细节。');
});
for (const id of ['view', 'zoom']) $(id).onchange = render;
$('mmWidth').onchange = () => guard(() => {
	if (busy) { $('mmWidth').value = design.mmWidth; return; }
	const width = number('mmWidth'); validateDesign({ ...design, mmWidth: width }); checkpoint(); design.mmWidth = width; render();
});
const names = ['无铜／覆阻焊', '有铜／覆阻焊', '露铜／开窗', '丝印'];
for (let i = 0; i < 4; i++) {
	const label = document.createElement('label'); label.className = 'swatch';
	const input = document.createElement('input'); input.type = 'color'; input.value = colors[i]; input.oninput = () => { colors[i] = input.value; render(); };
	label.append(input, document.createTextNode(names[i])); $('palette').append(label);
}
function download(blob, name) { const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
$('save').onclick = () => download(new Blob([JSON.stringify({ version: 2, ...design, pixels: Array.from(design.pixels), colors })], { type: 'application/json' }), 'pcb-artwork.json');
$('png').onclick = () => canvas.toBlob(blob => { if (blob) download(blob, 'pcb-artwork.png'); });
$('project').onchange = async e => {
	if (busy || !e.target.files[0]) return;
	try {
		if (e.target.files[0].size > 4000000) throw new Error('工程文件过大。');
		const data = JSON.parse(await e.target.files[0].text());
		if (data.version !== 2 || !Array.isArray(data.pixels)) throw new Error('不支持的工程格式。');
		validateDesign(data); checkpoint(); design = { width: data.width, height: data.height, mmWidth: data.mmWidth, holes: data.holes, pixels: Uint8Array.from(data.pixels) };
		if (Array.isArray(data.colors) && data.colors.length === 4 && data.colors.every(c => /^#[0-9a-f]{6}$/i.test(c))) { colors = data.colors; document.querySelectorAll('#palette input').forEach((input, i) => { input.value = colors[i]; }); }
		source?.close(); source = undefined; $('mmWidth').value = design.mmWidth; render(); message('工程已恢复。原始图片未包含在工程文件中，当前分色与孔洞已保留。');
	} catch (error) { message(error.message); }
};

function api() { if (typeof eda === 'undefined') throw new Error('当前为浏览器预览。请在立创 EDA 专业版插件内生成到 PCB。'); return eda; }
async function currentPcb() {
	const doc = await api().dmt_SelectControl.getCurrentDocumentInfo();
	if (doc?.documentType !== 3 || !doc.uuid || !doc.tabId) throw new Error('请打开普通 PCB 编辑页。');
	return doc;
}
async function assertActive(doc) { const current = await currentPcb(); if (current.uuid !== doc.uuid || current.tabId !== doc.tabId) throw new Error('活动 PCB 已切换，请返回原 PCB。'); }
async function cleanup(record) {
	await assertActive(record.doc);
	for (const id of [...record.ids].reverse()) {
		await assertActive(record.doc);
		const existing = await api().pcb_PrimitiveFill.get(id);
		if (existing && !(await api().pcb_PrimitiveFill.delete(id))) throw new Error(`图元 ${id} 移除失败，请保留记录并重试。`);
		if (existing && await api().pcb_PrimitiveFill.get(id)) throw new Error('移除后回读仍有图元，请重试。');
		record.ids.splice(record.ids.indexOf(id), 1); persist();
	}
}
async function lock(action) {
	if (busy) return;
	busy = true; drawing = false; render();
	try { await action(); } catch (e) { message(e.message); }
	finally { busy = false; $('cancel').disabled = true; $('progress').hidden = true; render(); }
}
$('cancel').onclick = () => { cancelled = true; message('正在停止并清理本次新增图元…'); };
$('write').onclick = () => lock(async () => {
	if (!$('confirm').checked) throw new Error('请先确认目标是工程副本中的空白装饰区。');
	if (batch?.ids?.length) throw new Error('请先移除最近一批图元，或在 EDA 检查并「保留这一批」后再写入。');
	const items = geometry(snapshot(), { x: number('x'), y: number('y'), angle: number('angle'), minimum: number('minimum') });
	if (!items.length) throw new Error('当前没有可生成的铜、开窗、丝印或圆孔。');
	const doc = await currentPcb();
	batch = { doc: { uuid: doc.uuid, tabId: doc.tabId }, ids: [], started: new Date().toISOString() };
	persist(); // Check persistent storage before the first PCB mutation.
	cancelled = false; $('cancel').disabled = false; $('progress').hidden = false; $('progress').max = items.length;
	try {
		for (const item of items) {
			if (cancelled) throw new Error('已停止写入。');
			await assertActive(doc);
			const polygon = api().pcb_MathPolygon.createPolygon(item.source);
			if (!polygon) throw new Error('EDA 无法创建多边形。');
			const primitive = await api().pcb_PrimitiveFill.create(item.layer, polygon, '', 0, 0, false);
			const id = primitive?.getState_PrimitiveId();
			if (!id) throw new Error('EDA 未返回新增图元 ID；请检查工程副本中是否有未记录残留。');
			batch.ids.push(id); persist();
			$('progress').value = batch.ids.length;
			message(`正在生成 ${batch.ids.length} / ${items.length} 个图元…`);
		}
		message(`已生成 ${batch.ids.length} 个图元（含 ${design.holes.length} 个圆形挖槽）。请检查 DRC 与 Gerber；本工具没有自动运行制造验收。`);
	} catch (error) {
		try { await cleanup(batch); message(`${error.message}\n已清理记录到的本次新增图元。未返回 ID 的对象仍需人工核对。`); }
		catch (cleanupError) { message(`${error.message}\n清理未完成：${cleanupError.message}\n恢复记录已保留，请返回原 PCB，点击移除最近一批。`); }
	}
});
$('remove').onclick = () => lock(async () => { if (!batch?.ids?.length) return; await cleanup(batch); message('最近一批记录内的图元已移除并回读确认。'); });
const keep = document.createElement('button'); keep.textContent = '保留这一批，开始下一批'; keep.style.marginTop = '8px';
keep.onclick = () => guard(() => { if (busy || !batch?.ids?.length) return; if (!window.confirm('保留当前 PCB 图元并放弃本插件对这一批的移除记录？请先在 EDA 检查和保存工程。')) return; batch = null; persist(); render(); message('已保留上一批，插件不再提供其批次移除。'); });
$('remove').after(keep);
window.addEventListener('resize', render);
window.addEventListener('beforeunload', e => { if (busy) { e.preventDefault(); e.returnValue = ''; } });
render();
if (batch?.ids?.length) message(`发现 ${batch.ids.length} 个图元的恢复记录。请返回写入时的 PCB 标签页后移除，或检查后保留。`);
