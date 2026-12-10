'use strict';

const patterns = {
	wave: [[[-0.5, 0], [-0.32, 0], [-0.18, 0.19], [0, -0.19], [0.18, 0.19], [0.32, 0], [0.5, 0]]],
	diamond: [
		[[-0.5, 0], [0, 0.33], [0.5, 0], [0, -0.33], [-0.5, 0]],
		[[-0.24, 0], [0, 0.16], [0.24, 0], [0, -0.16], [-0.24, 0]],
	],
};
const PCB_DOCUMENT = 3;
const TOP_SILKSCREEN = 3;
const MIL_PER_MM = 1000 / 25.4;

const form = document.getElementById('artwork');
const canvas = document.getElementById('preview');
const ctx = canvas.getContext('2d');
const status = document.getElementById('status');
const write = document.getElementById('write');
const undo = document.getElementById('undo');
let busy = false;
let lastWrite;

function num(name) {
	return form.elements.namedItem(name).valueAsNumber;
}

function artwork() {
	const width = num('width');
	const angle = num('angle') * Math.PI / 180;
	const stroke = num('stroke');
	const template = patterns[form.elements.namedItem('pattern').value];
	if (!template || !Number.isFinite(width) || width < 1 || width > 200 ||
		!Number.isFinite(stroke) || stroke < 0.1 || stroke > Math.min(5, width / 5) ||
		!Number.isFinite(angle)) return;
	const cos = Math.cos(angle);
	const sin = Math.sin(angle);
	const paths = template.map(chain => chain.map(([x, y]) => [
		width * (x * cos - y * sin),
		width * (x * sin + y * cos),
	]));
	return { paths, stroke };
}

function render() {
	ctx.clearRect(0, 0, canvas.width, canvas.height);
	const design = artwork();
	write.disabled = busy || !design || !form.checkValidity();
	undo.disabled = busy || !lastWrite;
	if (!design) return;
	const points = design.paths.flat();
	const maxX = Math.max(...points.map(([x]) => Math.abs(x))) + design.stroke / 2;
	const maxY = Math.max(...points.map(([, y]) => Math.abs(y))) + design.stroke / 2;
	const scale = Math.min(canvas.width * 0.40 / maxX, canvas.height * 0.37 / maxY);
	ctx.strokeStyle = '#eafff7';
	ctx.lineWidth = design.stroke * scale;
	ctx.lineCap = 'round';
	ctx.lineJoin = 'round';
	for (const chain of design.paths) {
		ctx.beginPath();
		chain.forEach(([x, y], i) => {
			const p = [canvas.width / 2 + x * scale, canvas.height / 2 - y * scale];
			if (i === 0) ctx.moveTo(...p);
			else ctx.lineTo(...p);
		});
		ctx.stroke();
	}
}

async function currentPcb() {
	const doc = await eda.dmt_SelectControl.getCurrentDocumentInfo();
	if (doc?.documentType !== PCB_DOCUMENT || !doc.uuid || !doc.tabId) {
		throw new Error('请先打开普通 PCB 编辑页。');
	}
	return doc;
}

async function assertActive(expected) {
	const current = await currentPcb();
	if (current.uuid !== expected.uuid || current.tabId !== expected.tabId) {
		throw new Error('活动 PCB 已切换，请返回原 PCB。');
	}
}

async function remove(batch) {
	await assertActive(batch.doc);
	const existing = new Set((await eda.pcb_PrimitiveLine.getAll(undefined, TOP_SILKSCREEN))
		.map(line => line.getState_PrimitiveId()));
	const remaining = batch.ids.filter(id => existing.has(id));
	await assertActive(batch.doc);
	if (remaining.length && !(await eda.pcb_PrimitiveLine.delete(remaining))) {
		throw new Error('部分图元可能仍在板上，请重试移除。');
	}
}

async function run(action) {
	if (busy) return;
	busy = true;
	render();
	try {
		await action();
	}
	catch (error) {
		status.textContent = error instanceof Error ? error.message : String(error);
	}
	finally {
		busy = false;
		render();
	}
}

form.addEventListener('input', render);
form.addEventListener('submit', event => {
	event.preventDefault();
	const design = artwork();
	const cx = num('x');
	const cy = num('y');
	if (!design || !Number.isFinite(cx) || !Number.isFinite(cy)) return;
	run(async () => {
		const doc = await currentPcb();
		const place = ([x, y]) => [(cx + x) * MIL_PER_MM, (cy + y) * MIL_PER_MM];
		const batch = { doc, ids: [] };
		status.textContent = '正在写入顶层丝印…';
		try {
			for (const chain of design.paths) {
				for (let i = 1; i < chain.length; i++) {
					await assertActive(doc);
					const [x1, y1] = place(chain[i - 1]);
					const [x2, y2] = place(chain[i]);
					const line = await eda.pcb_PrimitiveLine.create(
						'', TOP_SILKSCREEN, x1, y1, x2, y2, design.stroke * MIL_PER_MM, false,
					);
					const id = line?.getState_PrimitiveId();
					if (!id) throw new Error('编辑器未返回新增线段 ID。');
					batch.ids.push(id);
				}
			}
		}
		catch (error) {
			if (batch.ids.length) {
				try {
					await remove(batch);
				}
				catch {
					lastWrite = batch;
					throw new Error('写入中断。请回到原 PCB 后点击「移除上次写入」。');
				}
			}
			throw error;
		}
		lastWrite = batch;
		status.textContent = '已写入 ' + batch.ids.length + ' 条可编辑丝印线段，请在 PCB 中检查后保存。';
	});
});
undo.addEventListener('click', () => run(async () => {
	if (!lastWrite) return;
	await remove(lastWrite);
	lastWrite = undefined;
	status.textContent = '已移除上次写入的图案。';
}));
render();
