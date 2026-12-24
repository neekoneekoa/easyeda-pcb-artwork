/** Silkscreen operations. All EDA coordinates/font sizes/line widths use mil. */
export const MIL_PER_MM = 1000 / 25.4;
export function toMil(value, unit) {
	if (!Number.isFinite(value)) throw new Error('参数必须是有效数字。');
	return unit === 'mm' ? value * MIL_PER_MM : value;
}
const state = (item, key) => item[`getState_${key[0].toUpperCase()}${key.slice(1)}`]();
const near = (a, b) => typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < .001 : a === b;
export const attrKind = key => ({ designator: 'designator', name: 'name' })[String(key).toLowerCase()] || 'other';
export function overlaps(a, b) { return a.minX < b.maxX && a.maxX > b.minX && a.minY < b.maxY && a.maxY > b.minY; }
export function textBox(text, x, y, size, lineWidth = 0) {
	const w = Math.max(size, [...String(text)].reduce((n,c) => n + (c.charCodeAt(0) > 255 ? 1 : .65),0) * size) + lineWidth;
	const h = size * 1.25 + lineWidth;
	return { minX:x-w/2, maxX:x+w/2, minY:y-h/2, maxY:y+h/2 };
}
export function positionText(box, text, size, lineWidth, position, gap, lane = 0) {
	const dimensions = textBox(text,0,0,size,lineWidth);
	const w = dimensions.maxX; const h = dimensions.maxY;
	let x=(box.minX+box.maxX)/2; let y=(box.minY+box.maxY)/2;
	if (position === 'top') y=box.maxY+gap+h+lane*(2*h+gap);
	else if (position === 'bottom') y=box.minY-gap-h-lane*(2*h+gap);
	else if (position === 'left') x=box.minX-gap-w-lane*(2*w+gap);
	else if (position === 'right') x=box.maxX+gap+w+lane*(2*w+gap);
	else if (position === 'center') y-=lane*(2*h+gap);
	else throw new Error('未知文字位置。');
	return { x,y,rotation:0,alignMode:5 };
}
export class SilkService {
	constructor(eda, storage) { this.eda=eda; this.storage=storage; this.key='pcb-silk-journal-v1'; }
	load() { const raw=this.storage.getItem(this.key); return raw ? JSON.parse(raw) : null; }
	save(record) { this.storage.setItem(this.key,JSON.stringify(record)); }
	async document() {
		const doc=await this.eda.dmt_SelectControl.getCurrentDocumentInfo();
		if (doc?.documentType!==3 || !doc.uuid || !doc.tabId) throw new Error('请先打开普通 PCB 编辑页。');
		return { uuid:doc.uuid,tabId:doc.tabId };
	}
	async assert(doc) { const now=await this.document(); if(now.uuid!==doc.uuid || now.tabId!==doc.tabId) throw new Error('PCB 标签已切换，请返回操作时的 PCB 标签。'); }
	async scan(options) {
		const doc=await this.document();
		const [components,attrs,strings,selected]=await Promise.all([
			this.eda.pcb_PrimitiveComponent.getAll(),this.eda.pcb_PrimitiveAttribute.getAll(),this.eda.pcb_PrimitiveString.getAll(),this.eda.pcb_SelectControl.getAllSelectedPrimitives_PrimitiveId(),
		]);
		await this.assert(doc);
		const compMap=new Map(components.map(c=>[c.getState_PrimitiveId(),c]));
		const ids=new Set(selected); const layers=options.side==='top' ? [3] : options.side==='bottom' ? [4] : [3,4];
		const records=[]; let locked=0;
		for(const [kind,list] of [['attribute',attrs],['string',strings]]) for(const item of list) {
			if(!layers.includes(item.getState_Layer())) continue;
			const id=item.getState_PrimitiveId();
			const parent=kind==='attribute' ? item.getState_ParentPrimitiveId() : undefined;
			if(options.scope==='selected' && !ids.has(id) && !ids.has(parent)) continue;
			const component=compMap.get(parent);
			if(item.getState_PrimitiveLock() || component?.getState_PrimitiveLock()) { locked++;continue; }
			const role=kind==='attribute' ? attrKind(item.getState_Key()) : 'string';
			if(!options.roles.includes(role)) continue;
			records.push({id,parent,kind,role,item,component,layer:item.getState_Layer()});
		}
		return {doc,records,components,locked};
	}
	async plan(options) {
		const data=await this.scan(options); const changes=[]; let unplaced=0; let conflicts=0;
		const fontSize=options.resize ? toMil(options.fontSize,options.unit) : undefined;
		const lineWidth=options.resize ? toMil(options.lineWidth,options.unit) : undefined;
		const gap=toMil(options.gap,options.unit);
		if(options.resize && (!(fontSize>0) || !(lineWidth>0) || lineWidth>=fontSize || fontSize>1000)) throw new Error('字号和线宽必须大于 0，线宽小于字号；字号最大 1000 mil。');
		if(gap<0) throw new Error('间距不能为负数。');
		const obstacles=[]; const boxes=new Map();
		if(options.position!=='keep') {
			for(const component of data.components) {
				await this.assert(data.doc);
				const pins=await component.getAllPins();
				const box=pins.length ? await this.eda.pcb_Primitive.getPrimitivesBBox(pins.map(p=>p.getState_PrimitiveId())) : undefined;
				if(box && Object.values(box).every(Number.isFinite)) {
					const id=component.getState_PrimitiveId(); boxes.set(id,box);
					obstacles.push({box,layer:component.getState_Layer()===1 ? 3:4,owner:id});
				}
			}
			// Keep existing visible labels as obstacles, except labels this operation will place.
			const relocating=new Set(data.records.filter(r=>r.component).map(r=>r.id));
			const [attrs,strings]=await Promise.all([this.eda.pcb_PrimitiveAttribute.getAll(),this.eda.pcb_PrimitiveString.getAll()]);
			for(const item of [...attrs,...strings]) {
				if(relocating.has(item.getState_PrimitiveId()) || ![3,4].includes(item.getState_Layer())) continue;
				if(item.getState_ValueVisible && !item.getState_ValueVisible() && !item.getState_KeyVisible()) continue;
				const x=item.getState_X(), y=item.getState_Y();
				if(!Number.isFinite(x)||!Number.isFinite(y)) continue;
				// Conservative circumscribed square, independent of anchor or rotation.
				const b=textBox(item.getState_Text ? item.getState_Text() : item.getState_Value(),0,0,item.getState_FontSize(),item.getState_LineWidth());
				const radius=Math.hypot(b.maxX*2,b.maxY*2);
				obstacles.push({layer:item.getState_Layer(),box:{minX:x-radius,maxX:x+radius,minY:y-radius,maxY:y+radius}});
			}
		}
		const lanes=new Map();
		for(const r of data.records) {
			const patch={}; const item=r.item;
			if(options.resize) Object.assign(patch,{fontSize,lineWidth});
			if(r.kind==='attribute') {
				const visibility=r.role==='designator' ? options.designator : r.role==='name' ? options.name : 'keep';
				if(visibility!=='keep') { patch.valueVisible=visibility==='show'; if(visibility==='hide') patch.keyVisible=false; }
			}
			if(options.position!=='keep') {
				const box=boxes.get(r.parent);
				const size=fontSize??item.getState_FontSize(); const stroke=lineWidth??item.getState_LineWidth();
				const visible=patch.valueVisible??(item.getState_ValueVisible ? item.getState_ValueVisible()||item.getState_KeyVisible() : true);
				// Null coordinates represent inherited placement; the API cannot restore them faithfully.
				if(!box || !Number.isFinite(item.getState_X()) || !Number.isFinite(item.getState_Y())) { if(r.component) unplaced++; }
				else if(visible) {
					const text=item.getState_Value();
					const slot=`${r.parent}:${options.position}`; const lane=lanes.get(slot)||0;
					const candidates=options.position==='auto' ? ['top','bottom','right','left'] : [options.position];
					let found;
					for(const pos of candidates) {
						const p=positionText(box,text,size,stroke,pos,gap,lane);
						const tb=textBox(text,p.x,p.y,size,stroke);
						const collision=obstacles.some(o=>o.layer===r.layer && !(o.owner===r.parent && pos==='center') && overlaps(tb,o.box));
						if(options.position!=='auto' || !collision) { found={p,tb};break; }
					}
					if(found) { Object.assign(patch,found.p);obstacles.push({box:found.tb,layer:r.layer});lanes.set(slot,lane+1); }
					else conflicts++;
				}
			}
			const before={};
			for(const key of Object.keys(patch)) { before[key]=state(item,key); if(near(before[key],patch[key])) { delete before[key];delete patch[key]; } }
			if(Object.keys(patch).length) changes.push({kind:r.kind,id:r.id,parent:r.parent,layer:r.layer,before,after:patch});
		}
		return {doc:data.doc,changes,count:data.records.length,locked:data.locked,unplaced,conflicts};
	}
	api(kind) { return kind==='attribute' ? this.eda.pcb_PrimitiveAttribute : this.eda.pcb_PrimitiveString; }
	async apply(plan) {
		if(this.load()?.changes?.length) throw new Error('有上次修改的恢复记录，请先恢复或保留上次修改。');
		await this.assert(plan.doc);
		// Read every original before any write; reject changes since preview.
		for(const c of plan.changes) {
			const current=await this.api(c.kind).get(c.id);
			if(!current || current.getState_Layer()!==c.layer || current.getState_PrimitiveLock() || Object.entries(c.before).some(([k,v])=>!near(state(current,k),v))) throw new Error('图元已被修改或锁定，请重新预览。');
			if(c.parent && (current.getState_ParentPrimitiveId()!==c.parent || (await this.eda.pcb_PrimitiveComponent.get(c.parent))?.getState_PrimitiveLock())) throw new Error('器件归属或锁定状态已变化，请重新预览。');
		}
		const journal={doc:plan.doc,changes:[],time:new Date().toISOString()};this.save(journal);
		try {
			for(const c of plan.changes) {
				await this.assert(plan.doc); journal.changes.push(c);this.save(journal);
				if(!await this.api(c.kind).modify(c.id,c.after)) throw new Error(`修改失败：${c.id}`);
				const fresh=await this.api(c.kind).get(c.id);
				if(!fresh || Object.entries(c.after).some(([k,v])=>!near(state(fresh,k),v))) throw new Error(`回读不一致：${c.id}`);
			}
		} catch(error) {
			try { await this.restore(); } catch(restoreError) { throw new Error(`${error.message}；恢复未完成：${restoreError.message}。请返回原 PCB 后恢复。`); }
			throw new Error(`${error.message}；已恢复本次记录中的修改。`);
		}
		return journal.changes.length;
	}
	async restore() {
		const record=this.load(); if(!record?.changes?.length) return 0;
		await this.assert(record.doc);let restored=0;
		while(record.changes.length) {
			await this.assert(record.doc);const c=record.changes.at(-1);const current=await this.api(c.kind).get(c.id);
			if(!current) throw new Error(`图元 ${c.id} 已不存在，记录保留。`);
			if(Object.entries(c.before).some(([k,v])=>!near(state(current,k),v))) {
				if(!await this.api(c.kind).modify(c.id,c.before)) throw new Error(`恢复失败：${c.id}`);
				const fresh=await this.api(c.kind).get(c.id);
				if(!fresh||Object.entries(c.before).some(([k,v])=>!near(state(fresh,k),v))) throw new Error(`恢复回读不一致：${c.id}`);
			}
			record.changes.pop(); this.save(record);restored++;
		} return restored;
	}
	async display(action,side,transparency=60) {
		if(!Number.isFinite(transparency)||transparency<0||transparency>100) throw new Error('透明度范围为 0–100%。');
		const doc=await this.document();const layers=(await this.eda.pcb_Layer.getAllLayers()).filter(l=>(side==='top'?[3]:side==='bottom'?[4]:[3,4]).includes(l.id));
		if(!layers.length) throw new Error('未找到目标丝印层。');
		const key=`pcb-silk-display-${doc.uuid}`;
		if(action==='restore') {
			const record=JSON.parse(this.storage.getItem(key)||'null');if(!record) throw new Error('没有图层显示恢复记录。');
			for(const l of record) {
				await this.assert(doc);
				if(!await this.eda.pcb_Layer.modifyLayer(l.id,{transparency:l.transparency})) throw new Error('恢复透明度失败。');
				if(!await (l.layerStatus===1 ? this.eda.pcb_Layer.setLayerVisible(l.id) : this.eda.pcb_Layer.setLayerInvisible(l.id))) throw new Error('恢复图层显隐失败。');
			}this.storage.removeItem(key);return;
		}
		const saved=JSON.parse(this.storage.getItem(key)||'[]');
		for(const layer of layers) if(!saved.some(l=>l.id===layer.id)) saved.push({id:layer.id,transparency:layer.transparency,layerStatus:layer.layerStatus});
		this.storage.setItem(key,JSON.stringify(saved));
		try { for(const l of layers) {
			await this.assert(doc);
			if(action==='hide') { if(!await this.eda.pcb_Layer.setLayerInvisible(l.id)) throw new Error('隐藏图层失败。'); }
			else {
				if(!await this.eda.pcb_Layer.setLayerVisible(l.id)) throw new Error('显示图层失败。');
				if(!await this.eda.pcb_Layer.modifyLayer(l.id,{transparency:action==='show'?0:transparency})) throw new Error('客户端不支持此图层透明度，请用恢复显示或隐藏。');
			}
		} } catch(e) { throw new Error(`${e.message} 可点击「恢复原显示」。`); }
	}
}
