import { SilkService, MIL_PER_MM } from './silkscreen-core.js';
const $=id=>document.getElementById(id);
let plan;let busy=false;let previousUnit='mil';
function service() { if(typeof eda==='undefined') throw new Error('请从嘉立创 EDA 专业版的 PCB 菜单打开「丝印调整」。');return new SilkService(eda,localStorage); }
function options() { return Object.fromEntries(['scope','side','unit','position','designator','name'].map(k=>[k,$(k).value]).concat(['fontSize','lineWidth','gap'].map(k=>[k,Number($(k).value)]),[['resize',$('resize').checked],['roles',['designator','name','string','other'].filter(r=>$(`role-${r}`).checked)]])); }
function buttons() { document.querySelectorAll('input,select').forEach(i=>i.disabled=busy);document.querySelectorAll('button').forEach(b=>b.disabled=busy);$('apply').disabled=busy||!plan?.changes.length; }
async function run(action) { if(busy)return;busy=true;buttons();$('status').textContent='正在处理，请稍候…';try { await action(); } catch(e) { $('status').textContent=e.message; }finally{busy=false;buttons();} }
function clearPlan(message = '参数已变化，请点击「读取当前丝印」更新预览。') {
	plan = undefined;
	$('changes').replaceChildren();
	$('summary').textContent = message;
	buttons();
}
async function preview(updateStatus = true) {
	plan=undefined;$('changes').replaceChildren();$('summary').textContent='';plan=await service().plan(options());
	$('summary').textContent=`目标 ${plan.count} 个；将修改 ${plan.changes.length} 个；跳过锁定 ${plan.locked} 个；无法定位 ${plan.unplaced} 个；自动避让未找到位置 ${plan.conflicts} 个。`;
	$('changes').replaceChildren();
	for(const c of plan.changes.slice(0,100)) { const row=document.createElement('tr');for(const text of [`${c.kind==='attribute'?'属性文字':'普通文字'} · ${c.id}`,JSON.stringify(c.after)]) { const cell=document.createElement('td');cell.textContent=text;row.append(cell); }$('changes').append(row); }
	if (!updateStatus) return;
	$('status').textContent='预览已读取，点击应用后写入 PCB。';
	if (!plan.changes.length) $('status').textContent=plan.count ? '找到文字，但已经符合目标参数。' : '未找到符合条件的可调整文字，请检查板面、类型或选区。';
}
$('preview').onclick=()=>run(preview);
$('autoRead').onchange = () => {
	if ($('autoRead').checked) void run(preview);
};
$('auto').onclick=()=>run(async()=>{ $('resize').checked=true;$('unit').value='mil';previousUnit='mil';$('fontSize').value=30;$('lineWidth').value=5;$('gap').value=10;$('position').value='auto';$('designator').value='show';$('name').value='hide';$('role-designator').checked=true;$('role-name').checked=true;await preview(); });
$('apply').onclick = () => run(async () => {
	if (!plan) return;
	const n = await service().apply(plan);
	clearPlan('修改已完成，请重新读取以继续。');
	$('status').textContent = `已修改并回读确认 ${n} 个文字对象。可恢复上次修改，请运行 DRC 检查。`;
	if ($('autoRead').checked) {
		try {
			await preview(false);
		} catch (error) {
			clearPlan(`应用已完成，自动读取失败：${error.message}。请点击「读取当前丝印」重试。`);
		}
	}
});
$('undo').onclick=()=>run(async()=>{ const n=await service().restore();clearPlan();$('status').textContent=`已恢复 ${n} 个文字对象。`; });
$('keep').onclick=()=>run(async()=>{const s=service();const record=s.load();if(!record?.changes?.length){$('status').textContent='没有待保留的修改。';return;}await s.assert(record.doc);if(!window.confirm('保留已修改文字并清除插件的这一批恢复记录？'))return;s.save(null);$('status').textContent='已保留修改，插件恢复记录已清除。'; });
for(const [id,action] of [['hide','hide'],['show','show'],['fade','fade'],['restoreView','restore']]) $(id).onclick=()=>run(async()=>{await service().display(action,$('side').value,Number($('transparency').value));$('status').textContent=action==='restore'?'已恢复之前的丝印图层显示状态。':'丝印图层显示已调整；图元内容未修改。';});
$('drc').onclick=()=>run(async()=>{const s=service();const doc=await s.document();const result=await eda.pcb_Drc.check(true,false,true);await s.assert(doc);$('drcOutput').hidden=false;$('drcOutput').textContent=JSON.stringify(result,null,2);$('status').textContent=result.length?'DRC 有返回结果，请查看详细分组；分组数不是违规总数。':'DRC 返回空结果。';});
for (const input of document.querySelectorAll('[data-preview-parameters] input, [data-preview-parameters] select')) {
	input.addEventListener('change', () => {
		if (input.id === 'unit' && previousUnit !== input.value) {
			const factor = input.value === 'mm' ? 1 / MIL_PER_MM : MIL_PER_MM;
			for (const id of ['fontSize', 'lineWidth', 'gap']) {
				if ($(id).value !== '') $(id).value = Number((Number($(id).value) * factor).toPrecision(10));
			}
			previousUnit = input.value;
		}
		clearPlan();
		if ($('autoRead').checked) void run(preview);
	});
}
buttons();

$('status').textContent=typeof eda==='undefined' ? '请从嘉立创 EDA 专业版的 PCB 菜单打开。' : '已就绪。点击「读取当前丝印」查看调整预览。';

$('summary').textContent = typeof eda === 'undefined' ? '尚未连接 PCB 编辑器。' : '默认读取整板双面丝印。需要局部调整时，可改用选中的文字或器件。';
