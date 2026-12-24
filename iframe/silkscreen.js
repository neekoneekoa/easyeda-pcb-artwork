import { SilkService, MIL_PER_MM } from './silkscreen-core.js';
const $=id=>document.getElementById(id);
let plan;let busy=false;let previousUnit='mil';
function service() { if(typeof eda==='undefined') throw new Error('请在立创 EDA 专业版内打开「丝印整理」。浏览器只能查看界面。');return new SilkService(eda,localStorage); }
function options() { return Object.fromEntries(['scope','side','unit','position','designator','name'].map(k=>[k,$(k).value]).concat(['fontSize','lineWidth','gap'].map(k=>[k,Number($(k).value)]),[['resize',$('resize').checked],['roles',['designator','name','string','other'].filter(r=>$(`role-${r}`).checked)]])); }
function buttons() { document.querySelectorAll('input,select').forEach(i=>i.disabled=busy);document.querySelectorAll('button').forEach(b=>b.disabled=busy);$('apply').disabled=busy||!plan?.changes.length; }
async function run(action) { if(busy)return;busy=true;buttons();try { await action(); } catch(e) { $('status').textContent=e.message; }finally{busy=false;buttons();} }
function clearPlan() { plan=undefined;$('changes').replaceChildren();$('summary').textContent='参数已变化，请重新读取预览。';buttons(); }
async function preview() {
	plan=undefined;const result=await service().plan(options());plan=result;
	$('summary').textContent=`目标 ${plan.count} 个；将修改 ${plan.changes.length} 个；跳过锁定 ${plan.locked} 个；无法定位 ${plan.unplaced} 个；自动避让未找到位置 ${plan.conflicts} 个。`;
	$('changes').replaceChildren();
	for(const c of plan.changes.slice(0,100)) { const row=document.createElement('tr');for(const text of [`${c.kind==='attribute'?'属性文字':'普通文字'} · ${c.id}`,JSON.stringify(c.after)]) { const cell=document.createElement('td');cell.textContent=text;row.append(cell); }$('changes').append(row); }
	$('status').textContent='预览已读取，尚未修改 PCB。列表最多显示前 100 项。';
}
$('preview').onclick=()=>run(preview);
$('auto').onclick=()=>run(async()=>{ $('resize').checked=true;$('unit').value='mil';previousUnit='mil';$('fontSize').value=30;$('lineWidth').value=5;$('gap').value=10;$('position').value='auto';$('designator').value='show';$('name').value='hide';$('role-designator').checked=true;$('role-name').checked=true;await preview(); });
$('apply').onclick=()=>run(async()=>{if(!plan) return;const n=await service().apply(plan);plan=undefined;$('status').textContent=`已修改并回读确认 ${n} 个文字对象。可恢复上次修改；请运行 DRC 检查。`;$('summary').textContent='修改已完成，请重新读取以继续。';});
$('undo').onclick=()=>run(async()=>{ const n=await service().restore();clearPlan();$('status').textContent=`已恢复 ${n} 个文字对象。`; });
$('keep').onclick=()=>run(async()=>{const s=service();const record=s.load();if(!record?.changes?.length){$('status').textContent='没有待保留的修改。';return;}await s.assert(record.doc);if(!window.confirm('保留已修改文字并清除插件的这一批恢复记录？'))return;s.save(null);$('status').textContent='已保留修改，插件恢复记录已清除。'; });
for(const [id,action] of [['hide','hide'],['show','show'],['fade','fade'],['restoreView','restore']]) $(id).onclick=()=>run(async()=>{await service().display(action,$('side').value,Number($('transparency').value));$('status').textContent=action==='restore'?'已恢复之前的丝印图层显示状态。':'丝印图层显示已调整；图元内容未修改。';});
$('drc').onclick=()=>run(async()=>{const s=service();const doc=await s.document();const result=await eda.pcb_Drc.check(true,false,true);await s.assert(doc);$('drcOutput').hidden=false;$('drcOutput').textContent=JSON.stringify(result,null,2);$('status').textContent=result.length?'DRC 有返回结果，请查看详细分组；分组数不是违规总数。':'DRC 返回空结果。';});
for(const input of document.querySelectorAll('input,select')) input.addEventListener('change',()=>{if(input.id==='unit'){const factor=input.value==='mm'?1/MIL_PER_MM:MIL_PER_MM;if(previousUnit!==input.value)for(const id of ['fontSize','lineWidth','gap'])$(id).value=Number((Number($(id).value)*factor).toPrecision(10));previousUnit=input.value;}clearPlan();});
buttons();
