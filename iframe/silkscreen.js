import { SilkService, MIL_PER_MM, fitSilkRatio, unsupported } from './silkscreen-core.js';

const $ = id => document.getElementById(id);
const service = typeof eda === 'undefined' ? undefined : new SilkService(eda, localStorage);
let busy = false;
let previousUnit = $('unit').value;
let lastEdited = 'lineWidth';

function adjustRatio(id) {
	if (!$('resize').checked) return;
	const corrected = fitSilkRatio($('fontSize').valueAsNumber, $('lineWidth').valueAsNumber, id);
	if (corrected !== undefined) $(id).value = corrected;
}

for (const id of ['fontSize', 'lineWidth']) {
	$(id).oninput = () => { lastEdited = id; };
	$(id).onchange = () => {
		lastEdited = id;
		adjustRatio(id);
	};
}

function options() {
	return {
		scope: $('scope').value,
		side: $('side').value,
		unit: $('unit').value,
		position: $('position').value,
		secondary: $('secondary').value,
		allDirections: $('allDirections').checked,
		rotate: $('rotate').checked,
		searchFar: true,
		designator: $('designator').value,
		name: $('name').value,
		fontSize: $('fontSize').valueAsNumber,
		lineWidth: $('lineWidth').valueAsNumber,
		gap: $('gap').valueAsNumber,
		resize: $('resize').checked,
		numberMarker: $('numberMarker').checked,
		arrowMarker: $('arrowMarker').checked,
		avoidPads: $('avoidPads').checked,
		avoidSilk: $('avoidSilk').checked,
		avoidBody: $('avoidBody').checked,
		roles: ['designator', 'name', 'string', 'other'].filter(role => $('role-' + role).checked),
	};
}

function updateControls() {
	for (const input of document.querySelectorAll('input, select')) input.disabled = busy;
	$('allDirections').disabled = busy || ($('position').value==='keep' && $('secondary').value==='keep');
	$('execute').disabled = busy || !service;
	$('undo').disabled = busy || !service?.load()?.changes?.length;
	for (const id of ['lockSilk', 'unlockSilk', 'clearNumbers', 'saveSnapshot', 'restoreSnapshot']) $(id).disabled = busy || !service;
}

async function run(action, status = $('status')) {
	if (busy || !service) return;
	busy = true;
	updateControls();
	status.textContent = '正在处理，请稍候…';
	if (status === $('status')) $('summary').textContent = '';
	try {
		await action();
	} catch (error) {
		status.textContent = unsupported(error) && /^\s*not (implemented|supported)\s*\.?$/i.test(error?.message ?? String(error))
			? '当前 EDA 客户端不支持这项操作。请更新客户端后重试。'
			: error?.message ?? String(error);
	} finally {
		busy = false;
		updateControls();
	}
}

$('execute').onclick = () => run(async () => {
	adjustRatio(lastEdited);
	const plan = await service.plan(options());
	if (plan.warnings.length) $('summary').textContent = '本次检查不完整：' + plan.warnings.join('、') + '。请在 PCB 中复核。';
	const count = await service.apply(plan);
	$('status').textContent = count
		? '已调整 ' + count + ' 个丝印文字。请核对结果后在嘉立创 EDA 中保存工程。'
		: plan.conflicts ? '没有找到合适的放置位置。' : plan.locked ? '本次没有改动，部分丝印已锁定。' : plan.count ? '当前丝印已符合设置。' : '未找到符合条件的丝印文字，请检查范围和类型。';
	$('summary').textContent += ($('summary').textContent ? '\n' : '') + '跳过锁定 ' + plan.locked + ' 个，无法定位 ' + plan.unplaced
		+ ' 个，自动避让未找到位置 ' + plan.conflicts + ' 个。'
		+ (plan.rotated ? ' 竖排 ' + plan.rotated + ' 项。' : '')
		+ (plan.relocated ? ' 无标记外移 ' + plan.relocated + ' 项。' : '')
		+ (plan.markers.length ? ' 新增 ' + plan.markers.length + ' 个标记图元。' : '')
		+ (plan.lockedLabels.length ? '\n锁定并保留原位：' + plan.lockedLabels.slice(0,20).join('、') : '')
		+ (plan.unresolved.length ? '\n未找到位置，保留原位：' + plan.unresolved.slice(0,20).join('、') : '');
});

$('undo').onclick = () => run(async () => {
	const count = await service.restore();
	$('status').textContent = count
		? '已撤回最近一次调整。请在嘉立创 EDA 中保存工程。'
		: '没有可以撤回的调整。';
});

const lockStatus = $('lockStatus');
const snapshotStatus = $('snapshotStatus');
$('saveSnapshot').onclick = () => run(async () => {
	const count = await service.saveSnapshot();
	snapshotStatus.textContent = '已保存当前 PCB 的 ' + count + ' 项丝印文字状态。';
}, snapshotStatus);
$('restoreSnapshot').onclick = () => run(async () => {
	const {restored,removed,failed} = await service.restoreSnapshot();
	snapshotStatus.textContent = '已恢复 ' + restored + ' 项丝印文字，移除 ' + removed + ' 个新增标记。'
		+ (failed.length ? '\n未恢复 ' + failed.length + ' 项：' + failed.slice(0,10).join('、') : '')
		+ (restored||removed ? '\n请核对后在嘉立创 EDA 中保存工程。' : '');
}, snapshotStatus);

$('position').onchange = $('secondary').onchange = () => {
	const primary = $('position').value;
	for (const option of $('secondary').options) option.disabled = primary!=='keep' && option.value===primary;
	if ($('secondary').selectedOptions[0]?.disabled) $('secondary').value = 'keep';
	updateControls();
};
$('clearNumbers').onclick = () => run(async () => {
	const {removed, failed} = await service.clearNumbers();
	lockStatus.textContent = [
		'已清除 ' + removed + ' 个序号标记。',
		failed.length ? '未清除 ' + failed.length + ' 项：' + failed.slice(0, 10).join('、') : '',
		removed ? '请核对后在嘉立创 EDA 中保存工程。' : '仅清理本 PCB 有插件记录的序号。',
	].filter(Boolean).join('\n');
}, lockStatus);

for (const [id, locked] of [['lockSilk', true], ['unlockSilk', false]]) {
	$(id).onclick = () => run(async () => {
		const includeComponents = $('lockComponents').checked;
		const result = await service.setLocks(locked, includeComponents);
		const verb = locked ? '锁定' : '解锁';
		lockStatus.textContent = [
			'已' + verb + ' ' + result.silk + ' 个丝印图元' + (includeComponents ? '、' + result.components + ' 个元件。' : '。'),
			result.failed ? result.failed + ' 项未确认写入，请在原 PCB 中核对锁定状态。' : '',
			...result.issues,
			result.interrupted,
			result.silk || result.components || result.failed ? '请核对后在嘉立创 EDA 中保存工程。' : '',
		].filter(Boolean).join('\n');
	}, lockStatus);
}

$('unit').onchange = () => {
	const unit = $('unit').value;
	if (unit === previousUnit) return;
	const factor = unit === 'mm' ? 1 / MIL_PER_MM : MIL_PER_MM;
	for (const id of ['fontSize', 'lineWidth', 'gap']) {
		const input = $(id);
		if (input.value !== '') input.value = input.valueAsNumber * factor;
	}
	$('gap').min = unit === 'mm' ? '0.1524' : '6';
	previousUnit = unit;
};

updateControls();
$('status').textContent = service
	? '设置范围和参数后，点击「执行」。'
	: '请从嘉立创 EDA 专业版的 PCB 菜单打开。';
