/* global eda:readonly */
import { SilkService } from './silkscreen-core.js';

export function uniqueIdIssue(value) {
	if (value == null || value.trim() === '')
		return '缺失';
	if (/[�\p{Cc}\p{Cf}\p{Cs}]/u.test(value))
		return '疑似乱码或不可见字符';
	if (/[ÂÃ][\u0080-\u00BF]|[äåæçèé][\u0080-\u00BF][\u0080-\u00BF]|锟斤拷/.test(value)) {
		return '疑似编码错乱';
	}
	return '';
}

export async function inspectUniqueIds(eda) {
	const session = new SilkService(eda);
	const doc = await session.document();
	const components = await eda.pcb_PrimitiveComponent.getAll();
	await session.assert(doc);
	const issues = [];
	for (const component of components) {
		const value = component.getState_UniqueId();
		const issue = uniqueIdIssue(value);
		if (issue) {
			issues.push({
				designator: component.getState_Designator() || '（无位号）',
				value,
				issue,
			});
		}
	}
	return { total: components.length, issues };
}

if (typeof document !== 'undefined') {
	const scan = document.getElementById('scan');
	const status = document.getElementById('status');
	const results = document.getElementById('results');
	const rows = document.getElementById('rows');
	scan.onclick = async () => {
		scan.disabled = true;
		rows.replaceChildren();
		results.hidden = true;
		status.textContent = '正在读取当前 PCB…';
		try {
			if (typeof eda === 'undefined')
				throw new Error('请从嘉立创EDA专业版的 PCB 菜单打开此面板。');
			const { total, issues } = await inspectUniqueIds(eda);
			const missing = issues.filter(entry => entry.issue === '缺失').length;
			for (const { designator, value, issue } of issues) {
				const row = rows.insertRow();
				const display = value === undefined ? '—' : JSON.stringify(value);
				for (const text of [designator, display, issue]) row.insertCell().textContent = text;
			}
			results.hidden = issues.length === 0;
			status.textContent = `已检查 ${total} 个元件。疑似乱码 ${issues.length - missing} 个，缺失 ${missing} 个。`;
		}
		catch (error) {
			status.textContent = `检查失败：${error.message}`;
		}
		finally {
			scan.disabled = false;
		}
	};
	scan.click();
}
