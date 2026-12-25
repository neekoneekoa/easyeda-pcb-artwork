/* global eda:readonly */
import { SchematicStandardizer } from './schematic-standardizer.js';

const byId = id => document.getElementById(id);
const buttons = [...document.querySelectorAll('button')];
let plan;
let sample;
let busy = false;

function report(rows) {
	const table = byId('results');
	table.replaceChildren();
	for (const row of rows) {
		const item = table.insertRow();
		item.insertCell().textContent = row.ref || '（无位号）';
		const footprint = row.footprintChange?.join(' → ');
		item.insertCell().textContent = row.message || [row.target?.name, footprint && `封装变化 ${footprint}`].filter(Boolean).join(' · ') || '已处理';
	}
}

async function run(action) {
	if (busy)
		return;
	busy = true;
	buttons.forEach((button) => {
		button.disabled = true;
	});
	try {
		if (typeof eda === 'undefined')
			throw new Error('请从嘉立创EDA的原理图菜单打开。');
		const service = new SchematicStandardizer(eda, localStorage);
		await action(service);
	}
	catch (error) { byId('status').textContent = error.message; }
	finally {
		busy = false;
		buttons.forEach((button) => {
			button.disabled = false;
		});
		byId('preview-sample').disabled = !sample;
		byId('replace').disabled = !plan?.rows.some(row => row.target);
		byId('replace').textContent = plan?.source ? '确认替换' : '器件标准化';
	}
}

byId('preview').onclick = () => run(async (service) => {
	plan = undefined;
	report([]);
	plan = await service.preview();
	report(plan.rows);
	byId('status').textContent = `可替换 ${plan.rows.filter(row => row.target).length} 个。请核对目标器件。`;
});

byId('capture-sample').onclick = () => run(async (service) => {
	plan = undefined;
	sample = undefined;
	report([]);
	byId('sample').textContent = '尚未选定样板';
	sample = await service.captureSample();
	byId('sample').textContent = [sample.sample.ref, sample.sample.name].filter(Boolean).join(' · ');
	byId('status').textContent = '请在同一图页选中待替换器件，然后预览。';
});

byId('preview-sample').onclick = () => run(async (service) => {
	plan = undefined;
	report([]);
	plan = await service.preview(sample);
	report(plan.rows);
	byId('status').textContent = `可用样板替换 ${plan.rows.filter(row => row.target).length} 个。请核对引脚筛选结果与封装变化。`;
});

byId('replace').onclick = () => run(async (service) => {
	if (!plan?.rows.some(row => row.target))
		return;
	const action = plan.source ? '用样板替换预览中通过核对的器件' : '为预览中通过核对的器件执行标准化';
	const footprintWarning = plan.rows.some(row => row.target && row.footprintChange) ? ' 本次替换会改变封装，请核对 PCB。' : '';
	// eslint-disable-next-line no-alert
	if (!confirm(`${action}？请先保存工程副本。${footprintWarning}`))
		return;
	const snapshot = plan;
	plan = undefined;
	const batch = await service.standardize(snapshot);
	report(batch.pending.map(row => ({ ...row, message: row.state === 'replaced' ? '已替换，待检查连接' : '待复核替换结果' })));
	byId('status').textContent = '替换步骤结束，请运行「连接标准化」。';
});

byId('reconnect').onclick = () => run(async (service) => {
	const doc = await service.document();
	const { restored, issues } = await service.reconnect(doc);
	report(issues);
	await service.assert(doc);
	let marked = false;
	const markers = issues.filter(row => Number.isFinite(row.x) && Number.isFinite(row.y))
		.map(row => ({ type: 'circle', x: row.x, y: row.y, r: 8 }));
	if (markers.length) {
		marked = await eda.dmt_EditorControl.generateIndicatorMarkers(markers, { r: 255, g: 85, b: 55, alpha: 1 }, 2, false, doc.tabId);
	}
	byId('status').textContent = `已补回 ${restored} 处，${issues.length} 项待复核。${marked ? '画布已标记。' : ''}`;
});

byId('finish').onclick = () => run(async (service) => {
	const doc = await service.document();
	const batch = service.load(doc);
	if (!batch?.issues)
		throw new Error('请先运行连接标准化。');
	// eslint-disable-next-line no-alert
	if (!confirm('确认已复核该批连接，清除本页替换记录？'))
		return;
	await service.assert(doc);
	service.save(doc, null);
	await eda.dmt_EditorControl.removeIndicatorMarkers(doc.tabId);
	report([]);
	byId('status').textContent = '复核记录已清除。';
});
