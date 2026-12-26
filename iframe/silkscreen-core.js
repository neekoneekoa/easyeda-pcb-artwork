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
const validBox = box => box && ['minX','minY','maxX','maxY'].every(key => Number.isFinite(box[key]));
const expand = (box, gap) => ({minX:box.minX-gap,minY:box.minY-gap,maxX:box.maxX+gap,maxY:box.maxY+gap});
const pointBox = (a,b) => ({minX:Math.min(a.x,b.x),minY:Math.min(a.y,b.y),maxX:Math.max(a.x,b.x),maxY:Math.max(a.y,b.y)});
const samePoint = (a,b) => near(a.x,b.x) && near(a.y,b.y);
const directions = ['top','bottom','right','left'];

function arcPoints(start, end, degrees) {
	const angle=degrees*Math.PI/180;
	const dx=end.x-start.x, dy=end.y-start.y;
	if (!Number.isFinite(angle)||Math.abs(angle)>=2*Math.PI) return undefined;
	if (Math.abs(angle)<1e-8) return [end];
	const offset=0.5/Math.tan(angle/2);
	const cx=(start.x+end.x)/2-dy*offset, cy=(start.y+end.y)/2+dx*offset;
	const radius=Math.hypot(start.x-cx,start.y-cy);
	const first=Math.atan2(start.y-cy,start.x-cx);
	const step=2*Math.acos(Math.max(-1,1-0.5/Math.max(radius,0.5)));
	const count=Math.max(1,Math.ceil(Math.abs(angle)/step));
	if (count>4096) return undefined;
	return Array.from({length:count},(_,i)=>{
		if (i===count-1) return end;
		const a=first+angle*(i+1)/count;
		return {x:cx+radius*Math.cos(a),y:cy+radius*Math.sin(a)};
	});
}

function outlineSource(source) {
	if (!Array.isArray(source)) return undefined;
	if (source[0]==='R') {
		const [,x,y,w,h,rotation=0]=source;
		const round=(source.length>=8?source[7]:source[6])??0;
		if (![x,y,w,h,rotation,round].every(Number.isFinite)||w<=0||h<=0||round<0) return undefined;
		const r=Math.min(round,w/2,h/2);
		const path=[{x:r,y:0},{x:w-r,y:0}];
		for (const [end,next] of [
			[{x:w,y:-r},{x:w,y:r-h}],
			[{x:w-r,y:-h},{x:r,y:-h}],
			[{x:0,y:r-h},{x:0,y:-r}],
			[{x:r,y:0},undefined],
		]) {
			const arc=r?arcPoints(path.at(-1),end,-90):[end];
			if (!arc) return undefined;
			path.push(...arc);
			if (next) path.push(next);
		}
		const angle=rotation*Math.PI/180, cos=Math.cos(angle), sin=Math.sin(angle);
		return path.map(p=>({x:x+p.x*cos-p.y*sin,y:y+p.x*sin+p.y*cos}));
	}
	if (source[0]==='CIRCLE') {
		const [,x,y,r]=source;
		if (![x,y,r].every(Number.isFinite)||r<=0) return undefined;
		const left={x:x-r,y}, right={x:x+r,y};
		const upper=arcPoints(left,right,180), lower=arcPoints(right,left,180);
		return upper&&lower?[left,...upper,...lower]:undefined;
	}
	if (!source.slice(0,2).every(Number.isFinite)||source.length<5) return undefined;
	const path=[{x:source[0],y:source[1]}];
	let i=2;
	while (i<source.length) {
		const mode=source[i++];
		if (mode==='L') {
			const start=i;
			while (Number.isFinite(source[i])&&Number.isFinite(source[i+1])) {
				path.push({x:source[i],y:source[i+1]});
				i+=2;
			}
			if (start===i) return undefined;
		} else if (mode==='ARC'||mode==='CARC') {
			const [angle,x,y]=source.slice(i,i+3);
			if (![angle,x,y].every(Number.isFinite)) return undefined;
			const arc=arcPoints(path.at(-1),{x,y},angle);
			if (!arc) return undefined;
			path.push(...arc);
			i+=3;
		} else return undefined;
	}
	return path;
}

function segmentIntersectsBox(a,b,box) {
	let low=0, high=1;
	for (const [axis,min,max] of [['x',box.minX,box.maxX],['y',box.minY,box.maxY]]) {
		const delta=b[axis]-a[axis];
		if (!delta) {
			if (a[axis]<min||a[axis]>max) return false;
			continue;
		}
		const first=(min-a[axis])/delta, last=(max-a[axis])/delta;
		low=Math.max(low,Math.min(first,last));
		high=Math.min(high,Math.max(first,last));
		if (low>high) return false;
	}
	return true;
}

function mergeBoxes(boxes) {
	return boxes.reduce((a,b)=>a?{
		minX:Math.min(a.minX,b.minX), minY:Math.min(a.minY,b.minY),
		maxX:Math.max(a.maxX,b.maxX), maxY:Math.max(a.maxY,b.maxY),
	}:b,undefined);
}

function arrowStroke(a,b,width) {
	const length=Math.hypot(b.x-a.x,b.y-a.y);
	const dx=(b.x-a.x)*width/(2*length), dy=(b.y-a.y)*width/(2*length);
	const x=a.x-dx, y=a.y-dy;
	return [x-dy,y+dx,'L',b.x+dx-dy,b.y+dy+dx,b.x+dx+dy,b.y+dy-dx,x+dy,y-dx,x-dy,y+dx];
}

function arrowSegments(anchor, target, gap, stroke) {
	const center={x:(anchor.minX+anchor.maxX)/2,y:(anchor.minY+anchor.maxY)/2};
	const end={x:(target.minX+target.maxX)/2,y:(target.minY+target.maxY)/2};
	const distance=Math.hypot(end.x-center.x,end.y-center.y);
	if (!distance) return [];
	const x=(end.x-center.x)/distance, y=(end.y-center.y)/distance;
	const radius=box=>Math.min((box.maxX-box.minX)/(2*Math.abs(x)),(box.maxY-box.minY)/(2*Math.abs(y)));
	const margin=stroke/Math.SQRT2+2;
	const start=radius(expand(anchor,gap+margin)), stop=distance-radius(expand(target,margin));
	if (stop-start<24) return [];
	const point=(length,offset=0)=>({x:center.x+length*x-offset*y,y:center.y+length*y+offset*x});
	const tip=point(start);
	return [[point(stop),tip],[tip,point(start+16,9)],[tip,point(start+16,-9)]];
}

function boardSearchPoints(rings, step) {
	const points=[];
	for (const ring of rings) {
		const bounds={minX:Infinity,minY:Infinity,maxX:-Infinity,maxY:-Infinity};
		for (const {x,y} of ring) {
			bounds.minX=Math.min(bounds.minX,x); bounds.maxX=Math.max(bounds.maxX,x);
			bounds.minY=Math.min(bounds.minY,y); bounds.maxY=Math.max(bounds.maxY,y);
		}
		const width=bounds.maxX-bounds.minX, height=bounds.maxY-bounds.minY;
		if (!width||!height) continue;
		const spacing=Math.max(step,Math.sqrt(width*height/4096),width/96,height/96);
		const nx=Math.ceil(width/spacing), ny=Math.ceil(height/spacing);
		for (let row=0;row<ny;row++) for (let col=0;col<nx;col++) {
			points.push({x:bounds.minX+(col+.5)*width/nx,y:bounds.minY+(row+.5)*height/ny,rotation:0,alignMode:5});
		}
	}
	return points;
}

function nearbyPoints(anchor, text, size, stroke, gap, preferred) {
	const points=[];
	for (const offset of [0,-.5,.5,-1,1,-1.5,1.5]) {
		for (const direction of preferred) {
			const p=positionText(anchor,text,size,stroke,direction,gap);
			const axis=direction==='left'||direction==='right'?'y':'x';
			p[axis]+=offset*size;
			points.push(p);
		}
	}
	return points;
}

function containsPoint(polygon, {x,y}) {
	let inside = false;
	for (let i=0,j=polygon.length-1;i<polygon.length;j=i++) {
		const a=polygon[i], b=polygon[j];
		if ((a.y>y)!==(b.y>y) && x<(b.x-a.x)*(y-a.y)/(b.y-a.y)+a.x) inside=!inside;
	}
	return inside;
}

function closePaths(paths) {
	const pending=paths.filter(path=>path.length>=2);
	const rings=[];
	while (pending.length) {
		const path=[...pending.shift()];
		while (!samePoint(path[0],path.at(-1))) {
			const end=path.at(-1);
			const index=pending.findIndex(p=>samePoint(end,p[0])||samePoint(end,p.at(-1)));
			if (index<0) break;
			const next=[...pending.splice(index,1)[0]];
			if (!samePoint(end,next[0])) next.reverse();
			path.push(...next.slice(1));
		}
		if (path.length>=4 && samePoint(path[0],path.at(-1))) rings.push(path);
	}
	return rings;
}

function textBounds(item, patch = {}) {
	const x=patch.x??item.getState_X(), y=patch.y??item.getState_Y();
	const size=patch.fontSize??item.getState_FontSize(), stroke=patch.lineWidth??item.getState_LineWidth();
	if (![x,y,size,stroke].every(Number.isFinite)) return undefined;
	const value=item.getState_Text?.()??item.getState_Value?.()??'';
	const hasVisibility=item.getState_Text?.()===undefined && typeof item.getState_ValueVisible==='function';
	const showValue=patch.valueVisible??(hasVisibility?item.getState_ValueVisible():true);
	const showKey=patch.keyVisible??item.getState_KeyVisible?.();
	if (!showValue && !showKey) return undefined;
	const text=[showKey?item.getState_Key?.():'',showValue?value:''].filter(Boolean).join(' ');
	const bounds=textBox(text,0,0,size,stroke);
	const align=patch.alignMode??item.getState_AlignMode?.()??5;
	const angle=(patch.rotation??item.getState_Rotation?.()??0)*Math.PI/180;
	const dx=([0,1,2][Math.floor((align-1)/3)]-1)*-bounds.maxX||0;
	const dy=([0,1,2][(align-1)%3]-1)*bounds.maxY||0;
	const points=[bounds.minX,bounds.maxX].flatMap(a=>[bounds.minY,bounds.maxY].map(b=>({
		x:x+(a+dx)*Math.cos(angle)-(b+dy)*Math.sin(angle),
		y:y+(a+dx)*Math.sin(angle)+(b+dy)*Math.cos(angle),
	})));
	return mergeBoxes(points.map(p=>pointBox(p,p)));
}

export const SILK_DEFAULTS = {fontSize:40,lineWidth:6.1,gap:6};
export const MIN_STROKE_RATIO = 6 / 40;
export function fitSilkRatio(fontSize, lineWidth, edited) {
	if (![fontSize,lineWidth].every(value=>Number.isFinite(value)&&value>0)) return undefined;
	const minimumWidth = fontSize * MIN_STROKE_RATIO;
	if (lineWidth >= minimumWidth || minimumWidth - lineWidth <= minimumWidth * Number.EPSILON * 4) return undefined;
	return edited === 'fontSize' ? lineWidth / MIN_STROKE_RATIO : minimumWidth;
}

function validateSizing(options) {
	const gap=toMil(options.gap,options.unit);
	if (gap < 6-1e-8) throw new Error('焊盘与丝印的最小间距至少为 6 mil（0.1524 mm）。');
	if (!options.resize) return {gap};
	const fontSize=toMil(options.fontSize,options.unit), lineWidth=toMil(options.lineWidth,options.unit);
	if (fontSize<=0 || lineWidth<=0) throw new Error('字高和线宽须为正数。');
	if (fitSilkRatio(fontSize,lineWidth,'lineWidth')!==undefined) throw new Error('线宽／字高须至少为 6／40。');
	return {gap,fontSize,lineWidth};
}

export function unsupported(error) {
	return /not implemented|not supported|尚未实现|未实现|不支持/i.test(error?.message ?? String(error));
}
async function required(label, action) {
	try { return await action(); }
	catch (error) {
		if (!unsupported(error)) throw error;
		throw new Error('当前 EDA 客户端暂不支持'+label+'。请更新客户端后重试。');
	}
}

export class SilkService {
	constructor(eda, storage) { this.eda=eda; this.storage=storage; this.key='pcb-silk-journal-v1'; }
	load() { const raw=this.storage.getItem(this.key); return raw ? JSON.parse(raw) : null; }
	save(record) { this.storage.setItem(this.key,JSON.stringify(record)); }
	snapshotKey(doc) { return 'pcb-silk-snapshot-v1:'+doc.uuid; }
	async saveSnapshot() {
		const doc=await this.document(), entries=[];
		for (const kind of ['attribute','string']) {
			await this.assert(doc);
			for (const item of await required('读取丝印快照',()=>this.api(kind).getAll())) {
				const layer=item.getState_Layer();
				if (![3,4].includes(layer)) continue;
				const keys=['x','y','fontFamily','fontSize','lineWidth','rotation','alignMode','reverse','expansion','mirror','primitiveLock',
					...(kind==='attribute'?['keyVisible','valueVisible']:['text'])];
				const properties={};
				for (const key of keys) {
					const getter=item['getState_'+key[0].toUpperCase()+key.slice(1)];
					const value=getter?.call(item);
					if (value!==undefined) properties[key]=value;
				}
				entries.push({kind,id:item.getState_PrimitiveId(),layer,properties});
			}
		}
		await this.assert(doc);
		this.storage.setItem(this.snapshotKey(doc),JSON.stringify({entries,added:[]}));
		return entries.length;
	}
	async restoreSnapshot() {
		const doc=await this.document();
		const raw=this.storage.getItem(this.snapshotKey(doc));
		if (!raw) throw new Error('当前 PCB 没有已保存的丝印快照。');
		const snapshot=JSON.parse(raw);
		let restored=0, removed=0;
		const failed=[];
		for (const entry of [...snapshot.entries,...snapshot.added]) {
			await this.assert(doc);
			const api=this.api(entry.kind);
			try {
				const item=await api.get(entry.id);
				if (!item && entry.created) continue;
				if (!item || item.getState_Layer()!==entry.layer) throw new Error('图元已删除或已换层');
				const patch=Object.fromEntries(Object.entries(entry.properties??{})
					.filter(([key,value])=>!near(state(item,key),value)));
				if (!entry.created&&!Object.keys(patch).length) continue;
				const locked=item.getState_PrimitiveLock();
				await this.assert(doc);
				if (locked) await api.modify(entry.id,{primitiveLock:false});
				try {
					await this.assert(doc);
					if (entry.created) {
						await api.delete(entry.id);
						await this.assert(doc);
						if (await api.get(entry.id)) throw new Error('删除后仍可读到标记');
						removed++;
					} else {
						await api.modify(entry.id,{...patch,primitiveLock:entry.properties.primitiveLock??locked});
						await this.assert(doc);
						const fresh=await api.get(entry.id);
						if (!fresh||Object.entries(entry.properties).some(([key,value])=>!near(state(fresh,key),value))) throw new Error('回读状态不一致');
						restored++;
					}
				} catch (error) {
					await this.assert(doc);
					if (locked&&await api.get(entry.id)) await api.modify(entry.id,{primitiveLock:true});
					throw error;
				}
			} catch (error) {
				await this.assert(doc);
				failed.push(entry.id+'（'+error.message+'）');
			}
		}
		const journal=this.load();
		if ((restored||removed)&&journal?.doc.uuid===doc.uuid) this.save(null);
		return {restored,removed,failed};
	}
	numberKey(doc) { return 'pcb-silk-numbers-v1:'+doc.uuid; }
	numbers(doc) {
		const numbers=new Map(JSON.parse(this.storage.getItem(this.numberKey(doc))??'[]'));
		const journal=this.load();
		if (journal?.doc.uuid===doc.uuid) for (const change of journal.changes) {
			if (change.created&&change.kind==='string'&&!numbers.has(change.id)) numbers.set(change.id,null);
		}
		return numbers;
	}
	async clearNumbers() {
		const doc=await this.document(), numbers=this.numbers(doc), api=this.api('string');
		let removed=0;
		const failed=[];
		for (const [id,label] of numbers) {
			await this.assert(doc);
			try {
				const item=await api.get(id);
				await this.assert(doc);
				if (item) {
					const text=item.getState_Text();
					if (![3,4].includes(item.getState_Layer()) || (label!==null?text!==label:!/^#\d+$/.test(text))) {
						failed.push(id+'（文字或图层已改变）');
						continue;
					}
					const wasLocked=item.getState_PrimitiveLock();
					if (wasLocked) {
						await api.modify(id,{primitiveLock:false});
						await this.assert(doc);
					}
					try {
						await api.delete(id);
						await this.assert(doc);
						if (await api.get(id)) throw new Error('删除后仍能读到图元');
					} catch (error) {
						await this.assert(doc);
						if (wasLocked && await api.get(id)) await api.modify(id,{primitiveLock:true});
						throw error;
					}
					removed++;
				}
				await this.assert(doc);
				numbers.delete(id);
				this.storage.setItem(this.numberKey(doc),JSON.stringify([...numbers]));
				const journal=this.load();
				if (journal?.doc.uuid===doc.uuid) {
					journal.changes=journal.changes.filter(change=>change.id!==id||change.kind!=='string');
					this.save(journal);
				}
			} catch (error) {
				await this.assert(doc);
				failed.push(id+'（'+error.message+'）');
			}
		}
		return {removed,failed};
	}
	async document() {
		const doc=await required('读取当前 PCB',()=>this.eda.dmt_SelectControl.getCurrentDocumentInfo());
		if (doc?.documentType!==3 || !doc.uuid || !doc.tabId) throw new Error('请先打开普通 PCB 编辑页。');
		return { uuid:doc.uuid,tabId:doc.tabId };
	}
	async assert(doc) { const now=await this.document(); if(now.uuid!==doc.uuid || now.tabId!==doc.tabId) throw new Error('PCB 标签已切换，请返回操作时的 PCB 标签。'); }
	async setLocks(locked, includeComponents) {
		const doc = await this.document();
		const types = [
			['Attribute', '器件属性文字'], ['String', '普通文字'], ['Fill', '填充'],
			['Line', '线段'], ['Polyline', '折线'], ['Arc', '圆弧'],
			['Image', '矢量图案'], ['Object', '图片'], ['Dimension', '尺寸标注'],
		];
		if (includeComponents) {
			const component = ['Component', '元件'];
			if (locked) types.push(component);
			else types.unshift(component);
		}
		const result = {silk: 0, components: 0, failed: 0, issues: [], interrupted: ''};
		try {
			for (const [type, label] of types) {
				await this.assert(doc);
				const api = this.eda['pcb_Primitive' + type];
				let items;
				try {
					items = await api?.getAll?.();
					if (!Array.isArray(items)) throw new Error('无法读取列表');
				} catch (error) {
					result.issues.push(label + '列表无法读取（' + error.message + '）');
					continue;
				}
				for (const item of items) {
					if (type !== 'Component' && ![3, 4].includes(item.getState_Layer())) continue;
					if (item.getState_PrimitiveLock() === locked) continue;
					await this.assert(doc);
					const id = item.getState_PrimitiveId();
					try {
						await api.modify(id, {primitiveLock: locked});
						await this.assert(doc);
						const fresh = await api.get(id);
						if (fresh?.getState_PrimitiveLock() !== locked) throw new Error('锁定状态回读不一致');
						result[type === 'Component' ? 'components' : 'silk']++;
					} catch (error) {
						result.failed++;
						if (result.failed <= 10) result.issues.push(label + ' ' + id + '（' + error.message + '）');
						await this.assert(doc);
					}
				}
			}
		} catch (error) {
			result.interrupted = error.message;
		}
		return result;
	}
	async scan(options) {
		const doc=await this.document();
		const [components,attrs,strings,selected]=await Promise.all([
			required('读取元件',()=>this.eda.pcb_PrimitiveComponent.getAll()),
			required('读取器件丝印',()=>this.eda.pcb_PrimitiveAttribute.getAll()),
			required('读取普通丝印文字',()=>this.eda.pcb_PrimitiveString.getAll()),
			options.scope==='selected'?required('读取 PCB 选区',()=>this.eda.pcb_SelectControl.getAllSelectedPrimitives_PrimitiveId()):[],
		]);
		await this.assert(doc);
		const compMap=new Map(components.map(c=>[c.getState_PrimitiveId(),c]));
		const ids=new Set(selected); const layers=options.side==='top' ? [3] : options.side==='bottom' ? [4] : [3,4];
		const records=[], lockedLabels=[];
		const numbers=this.numbers(doc);
		for(const [kind,list] of [['attribute',attrs],['string',strings]]) for(const item of list) {
			if(!layers.includes(item.getState_Layer())) continue;
			const id=item.getState_PrimitiveId();
			if (kind==='string'&&numbers.has(id)&&/^#\d+$/.test(item.getState_Text())) continue;
			const parent=kind==='attribute' ? item.getState_ParentPrimitiveId() : undefined;
			if(options.scope==='selected' && !ids.has(id) && !ids.has(parent)) continue;
			const component=compMap.get(parent);
			const role=kind==='attribute' ? attrKind(item.getState_Key()) : 'string';
			if(!options.roles.includes(role)) continue;
			if (item.getState_PrimitiveLock() || component?.getState_PrimitiveLock()) {
				const label=item.getState_Text?.()??item.getState_Value?.()??id;
				lockedLabels.push(label);
				continue;
			}
			records.push({id,parent,kind,role,item,component,layer:item.getState_Layer()});
		}
		return {doc,records,components,locked:lockedLabels.length,lockedLabels,attributes:attrs,strings};
	}
	async placementGeometry(data, options, gap) {
		const boxes=new Map(), obstacles=[], warnings=new Set();
		const unavailable=new Set();
		const optional=async (key,label,action)=>{
			if (unavailable.has(key)) return undefined;
			try { return await action(); }
			catch (error) {
				if (!unsupported(error)) throw error;
				unavailable.add(key);
				warnings.add(label);
				return undefined;
			}
		};
		const read=async (type,layer,netFilter,label)=>{
			const api=this.eda['pcb_Primitive'+type];
			if (typeof api?.getAll!=='function') {
				warnings.add(label);
				return [];
			}
			return (await optional(type+'列表:'+label,label,()=>netFilter?api.getAll(undefined,layer):api.getAll(layer)))??[];
		};
		const bounds=(ids,label)=>optional('边界:'+label,label,()=>this.eda.pcb_Primitive.getPrimitivesBBox(ids));
		const bbox=async (item,label)=>{
			const box=await bounds([item.getState_PrimitiveId()],label);
			return validBox(box)?box:undefined;
		};
		const add= (box,layers,margin=0) => {
			if (box) for (const layer of layers) obstacles.push({box:expand(box,margin),layer});
		};
		const silkLayers=layer=>layer===1||layer===2?[layer+2]:[3,4];
		const targetParents=new Set(data.records.map(record=>record.parent));
		const ownPads=new Set();
		const addPad=async (pad,fallback)=>{
			const id=pad.getState_PrimitiveId();
			if (ownPads.has(id)) return;
			ownPads.add(id);
			const box=await bbox(pad,'单个焊盘边界')??fallback;
			if (!box) { warnings.add('部分焊盘或槽孔边界'); return; }
			const layer=pad.getState_Layer?.();
			const mask=pad.getState_SolderMaskAndPasteMaskExpansion?.();
			for (const side of silkLayers(layer)) {
				const expansion=side===3?mask?.topSolderMask:mask?.bottomSolderMask;
				add(box,[side],gap+Math.max(0,expansion||0));
			}
			const hole=pad.getState_Hole?.();
			if (hole) {
				const x=pad.getState_X?.(), y=pad.getState_Y?.();
				const radius=Math.max(hole[1],hole[2]??0)/2+Math.hypot(pad.getState_HoleOffsetX?.()||0,pad.getState_HoleOffsetY?.()||0);
				add(Number.isFinite(x+y+radius)?expand(pointBox({x,y},{x,y}),radius):box,[3,4],gap);
			}
		};
		for (const component of data.components) {
			await this.assert(data.doc);
			const id=component.getState_PrimitiveId();
			const pins=options.avoidPads||targetParents.has(id)||options.avoidBody
				?(await optional('引脚','元件焊盘',()=>component.getAllPins()))??[]:[];
			const pinBox=pins.length?await bounds(pins.map(pin=>pin.getState_PrimitiveId()),'元件焊盘边界'):undefined;
			if (validBox(pinBox)) boxes.set(id,pinBox);
			if (options.avoidBody) {
				const outline=await bbox(component,'元件外形边界');
				if (!outline) warnings.add('元件外形边界');
				const body=mergeBoxes([outline,boxes.get(id)].filter(Boolean));
				add(body,[3,4],gap);
				if (body) boxes.set(id,body);
			}
			if (options.avoidPads) for (const pin of pins) await addPad(pin,boxes.get(id));
		}
		const layers=options.side==='top'?[3]:options.side==='bottom'?[4]:[3,4];
		if (options.avoidPads) {
			for (const pad of await read('Pad',undefined,false,'独立焊盘与槽孔')) await addPad(pad);
			for (const via of await read('Via',undefined,false,'过孔')) {
				const box=await bbox(via,'过孔边界');
				if (!box) warnings.add('过孔边界');
				add(box,[3,4],gap);
			}
		}
		const paths=[], edges=[];
		const lineTypes=['Line','Arc','Polyline'];
		const needsOutline=options.avoidPads||options.numberMarker||options.arrowMarker||options.searchFar
			|| (options.avoidSilk||options.avoidBody)&&data.records.some(r=>r.kind==='string');
		for (const type of (needsOutline?lineTypes:[])) {
			for (const item of await read(type,11,true,'板框与开槽')) {
				if (type==='Line') {
					paths.push([{x:item.getState_StartX(),y:item.getState_StartY()},{x:item.getState_EndX(),y:item.getState_EndY()}]);
					continue;
				}
				const polygon=type==='Polyline'
					? await optional('轮廓图元','板框与开槽曲线',()=>item.getState_Polygon?.())
					: undefined;
				const source=type==='Arc'
					? [item.getState_StartX(),item.getState_StartY(),'ARC',item.getState_ArcAngle(),item.getState_EndX(),item.getState_EndY()]
					: await optional('轮廓源数据','板框与开槽曲线',()=>polygon?.getSource?.());
				const path=outlineSource(source)??await optional('曲线离散','板框与开槽曲线',()=>polygon?.discretize?.({tolerance:0.5}));
				if (path?.length) {
					const closed=source?.[0]==='R'||source?.[0]==='CIRCLE';
					paths.push(closed&&!samePoint(path[0],path.at(-1))?[...path,path[0]]:path);
				}
				else {
					warnings.add('板框与开槽曲线');
				}
			}
		}
		const rings=closePaths(paths);
		for (const path of paths) {
			for (let i=1;i<path.length;i++) edges.push([path[i-1],path[i]]);
		}
		for (const layer of layers) {
			if (options.avoidPads) {
				for (const type of [...lineTypes,'Fill']) {
					for (const item of await read(type,layer+2,lineTypes.includes(type),'阻焊开窗')) {
						const box=await bbox(item,'阻焊开窗边界');
						if (!box) warnings.add('阻焊开窗边界');
						add(box,[layer],gap);
					}
				}
			}
			if (options.avoidSilk) {
				for (const type of [...lineTypes,'Fill','Image','Object']) {
					for (const item of await read(type,layer,lineTypes.includes(type),'丝印线条或图案')) {
						const box=await bbox(item,'丝印图案边界');
						if (!box) warnings.add('丝印图案边界');
						add(box,[layer]);
					}
				}
			}
		}
		if (options.avoidSilk || options.numberMarker || options.arrowMarker) {
			for (const item of [...data.attributes,...data.strings]) {
				const box=textBounds(item);
				if (box) obstacles.push({box,layer:item.getState_Layer(),id:item.getState_PrimitiveId()});
			}
		}
		await this.assert(data.doc);
		const canRelocate=!!rings.length&&!warnings.has('板框与开槽曲线');
		if ((options.numberMarker||options.arrowMarker||options.searchFar)&&!canRelocate) warnings.add('闭合板框（无法搜索板内远处）');
		return {boxes,obstacles,rings,edges,canRelocate,warnings:[...warnings]};
	}
	async plan(options) {
		const {fontSize,lineWidth,gap}=validateSizing(options);
		const data=await this.scan(options);
		const changes=[], markers=[], unresolved=[];
		let unplaced=0, conflicts=0;
		const hasRules=options.avoidPads||options.avoidSilk||options.avoidBody;
		const needsGeometry=hasRules||options.position!=='keep'||options.numberMarker||options.arrowMarker||options.searchFar;
		const {boxes,obstacles,rings,edges,canRelocate,warnings}=needsGeometry
			?await this.placementGeometry(data,options,gap)
			:{boxes:new Map(),obstacles:[],rings:[],edges:[],canRelocate:false,warnings:[]};
		const pInside=(x,y)=>rings.reduce((count,ring)=>count+Number(containsPoint(ring,{x,y})),0)%2===1;
		const fits=(box,layer,ids)=>box &&
			(!rings.length||[[box.minX,box.minY],[box.minX,box.maxY],[box.maxX,box.minY],[box.maxX,box.maxY]].every(([x,y])=>pInside(x,y))) &&
			!edges.some(([a,b])=>segmentIntersectsBox(a,b,expand(box,options.avoidPads?gap+1:1))) &&
			!obstacles.some(o=>o.layer===layer && (!o.id||!ids.has(o.id)) && overlaps(box,o.box));
		const usedNumbers=new Set(data.strings.map(item=>String(item.getState_Text?.()??'')).filter(text=>/^#\d+$/.test(text)));
		const boardPoints=canRelocate&&(options.searchFar||options.numberMarker||options.arrowMarker||data.records.some(r=>r.kind==='string'))
			?boardSearchPoints(rings,Math.max(8,(fontSize??40)/4)):[];
		const rotations=options.rotate?[0,90]:[0];
		let relocated=0, rotated=0;
		let nextNumber=1;
		const groups=new Map();
		for (const r of data.records) {
			const key=r.parent&&['designator','name'].includes(r.role)?JSON.stringify([r.parent,r.layer]):r.id;
			if (!groups.has(key)) groups.set(key,[]);
			let patch=options.resize?{fontSize,lineWidth}:{};
			if (r.kind==='attribute') {
				const visibility=r.role==='designator'?options.designator:r.role==='name'?options.name:'keep';
				if (visibility!=='keep') {
					patch.valueVisible=visibility==='show';
					if (visibility==='hide') patch.keyVisible=false;
				}
			}
			groups.get(key).push({...r,patch});
		}
		const orderedGroups=[...groups.values()].sort((a,b)=>
			Number(b.some(entry=>entry.role==='designator'))-Number(a.some(entry=>entry.role==='designator')));
		for (const group of orderedGroups) {
			group.sort((a,b)=>Number(b.role==='designator')-Number(a.role==='designator'));
			const r=group[0], ids=new Set(group.map(entry=>entry.id));
			const visible=group.filter(entry=>textBounds(entry.item,entry.patch));
			const inherited=group.filter(({item,patch})=>!Number.isFinite(item.getState_X())||!Number.isFinite(item.getState_Y()))
				.filter(({item,patch})=>patch.valueVisible??(item.getState_ValueVisible?.()||item.getState_KeyVisible?.()||!item.getState_ValueVisible));
			const label=group.map(({item})=>item.getState_Text?.()??item.getState_Value?.()??'').filter(Boolean).join(' / ');
			const box=boxes.get(r.parent);
			const original=visible.map(entry=>textBounds(entry.item,entry.patch));
			const existing=mergeBoxes(original);
			const centered=visible.map(entry=>textBounds(entry.item,{...entry.patch,x:0,y:0,rotation:0,alignMode:5}));
			const width=Math.max(0,...centered.map(b=>b.maxX-b.minX));
			const height=centered.reduce((n,b)=>n+b.maxY-b.minY,0)+gap*Math.max(0,centered.length-1);
			const size=fontSize??r.item.getState_FontSize(), stroke=lineWidth??r.item.getState_LineWidth();
			const extent=rotation=>rotation===90?{w:height,h:width}:{w:width,h:height};
			const groupBox=p=>{
				const {w,h}=extent(p.rotation);
				return {minX:p.x-w/2,maxX:p.x+w/2,minY:p.y-h/2,maxY:p.y+h/2};
			};
			const separated=original.some((a,i)=>original.slice(i+1).some(b=>overlaps(a,b)))
				|| (visible.length>1&&(existing.maxX-existing.minX>width+2*gap||existing.maxY-existing.minY>height+2*gap));
			const originalFits=existing&&!separated&&original.every(b=>fits(b,r.layer,ids));
			const nearOwner=box&&existing&&overlaps(existing,expand(box,Math.max(size*2,gap*2)));
			const needsMove=needsGeometry&&existing&&(
				!originalFits || (box&&options.position!=='keep'&&(options.position!=='auto'||!nearOwner))
			);
			if (inherited.length && r.component && needsGeometry) {
				unplaced+=inherited.length;
				if (hasRules) for (const entry of group) entry.patch={};
			} else if (needsMove) {
				const center={x:(existing.minX+existing.maxX)/2,y:(existing.minY+existing.maxY)/2};
				const anchor=box??pointBox(center,center);
				const priority=[options.position,options.secondary].filter(direction=>directions.includes(direction));
				const preferred=[...new Set([...priority,...(options.allDirections!==false||!priority.length?directions:[])])];
				const candidate=(direction,lane,rotation=0)=>{
					const x=(anchor.minX+anchor.maxX)/2,y=(anchor.minY+anchor.maxY)/2;
					const p={x,y,rotation,alignMode:5};
					const {w,h}=extent(rotation);
					const stride=lane+0.5;
					if (direction==='top') p.y=anchor.maxY+h*stride+gap*(lane+1);
					if (direction==='bottom') p.y=anchor.minY-h*stride-gap*(lane+1);
					if (direction==='right') p.x=anchor.maxX+w*stride+gap*(lane+1);
					if (direction==='left') p.x=anchor.minX-w*stride-gap*(lane+1);
					return p;
				};
				let position;
				for (const direction of preferred) {
					const offsets=[0,-.5,.5,-1,1,-1.5,1.5];
					position=offsets.flatMap(offset=>rotations.map(rotation=>{
						const p=candidate(direction,0,rotation);
						const axis=direction==='left'||direction==='right'?'y':'x';
						p[axis]+=offset*size;
						return p;
					})).find(p=>fits(groupBox(p),r.layer,ids));
					if (position) break;
				}
				const distance=p=>(p.x-center.x)**2+(p.y-center.y)**2;
				if (!position && r.kind==='string') {
					for (const point of boardPoints) {
						if (position&&distance(position)<=distance(point)) continue;
						if (fits(groupBox(point),r.layer,ids)) position=point;
					}
				}
				if (!position && !(originalFits&&nearOwner) && box && canRelocate && (options.numberMarker||options.arrowMarker)) {
					while (usedNumbers.has('#'+nextNumber)) nextNumber++;
					const tag='#'+nextNumber;
					if (options.numberMarker) {
						const tagSize=size;
						const tagStroke=fitSilkRatio(size,stroke,'lineWidth')??stroke;
						const markerBox=p=>textBox(tag,p.x,p.y,tagSize,tagStroke);
						const makeTag=p=>({kind:'string',layer:r.layer,x:p.x,y:p.y,text:tag,size:tagSize,stroke:tagStroke});
						const localTags=nearbyPoints(anchor,tag,tagSize,tagStroke,gap,directions)
							.filter(p=>fits(markerBox(p),r.layer,ids));
						const cx=(anchor.minX+anchor.maxX)/2, cy=(anchor.minY+anchor.maxY)/2;
						const distance=p=>(p.x-cx)**2+(p.y-cy)**2;
						const candidates=localTags.length?[...boardPoints].sort((a,b)=>distance(a)-distance(b)):[];
						for (const far of candidates.flatMap(p=>rotations.map(rotation=>({...p,rotation})))) {
							const farBox=groupBox(far);
							if (!fits(farBox,r.layer,ids)) continue;
							const remoteTags=nearbyPoints(farBox,tag,tagSize,tagStroke,gap,directions)
								.filter(p=>fits(markerBox(p),r.layer,ids));
							const local=localTags.find(p=>!overlaps(markerBox(p),farBox)
								&&remoteTags.some(remote=>!overlaps(markerBox(p),markerBox(remote))));
							if (!local) continue;
							const remote=remoteTags.find(p=>!overlaps(markerBox(local),markerBox(p)));
							position=far;
							for (const p of [local,remote]) {
								markers.push(makeTag(p));
								obstacles.push({box:markerBox(p),layer:r.layer});
							}
							usedNumbers.add(tag);
							break;
						}
					}
					if (options.arrowMarker&&!position) {
						const cx=(anchor.minX+anchor.maxX)/2, cy=(anchor.minY+anchor.maxY)/2;
						const distance=p=>(p.x-cx)**2+(p.y-cy)**2;
						const straight=Array.from({length:12},(_,i)=>directions.map(direction=>candidate(direction,i+1))).flat();
						for (const far of [...straight,...[...boardPoints].sort((a,b)=>distance(a)-distance(b))].flatMap(p=>rotations.map(rotation=>({...p,rotation})))) {
							const farBox=groupBox(far);
							if (!fits(farBox,r.layer,ids)) continue;
							const lineStroke=Math.max(6,stroke);
							const segments=arrowSegments(anchor,farBox,gap,lineStroke);
							if (!segments.length) continue;
							const lineBoxes=segments.flatMap(([a,b])=>{
								const steps=Math.ceil(Math.hypot(b.x-a.x,b.y-a.y)/24);
								const at=i=>({x:a.x+(b.x-a.x)*i/steps,y:a.y+(b.y-a.y)*i/steps});
								return Array.from({length:steps},(_,i)=>expand(pointBox(at(i),at(i+1)),lineStroke/Math.SQRT2));
							});
							if (!lineBoxes.every(b=>fits(b,r.layer,ids))) continue;
							position=far;
							for (const [a,b] of segments) markers.push({kind:'fill',layer:r.layer,source:arrowStroke(a,b,lineStroke)});
							for (const b of lineBoxes) obstacles.push({box:b,layer:r.layer});
							break;
						}
					}
				}
				if (!position && options.searchFar && !originalFits) {
					for (const point of boardPoints) {
						if (position&&distance(position)<=distance(point)) continue;
						position=rotations.map(rotation=>({...point,rotation}))
							.find(p=>fits(groupBox(p),r.layer,ids))??position;
					}
					if (position) relocated+=visible.length;
				}
				if (position) {
					if (position.rotation===90) rotated+=visible.length;
					let top=position.y+height/2;
					for (const [index,entry] of visible.entries()) {
						const h=centered[index].maxY-centered[index].minY;
						const offset=top-h/2-position.y;
						Object.assign(entry.patch,position,position.rotation===90
							?{x:position.x-offset}:{y:position.y+offset});
						top-=h+gap;
					}
				} else if (!originalFits||!nearOwner) {
					conflicts+=visible.length;
					unresolved.push(label||r.id);
					if (!originalFits) for (const entry of group) entry.patch={};
				}
			}
			for (const {id,item,patch,kind,parent,layer} of group) {
				const index=obstacles.findIndex(o=>o.id===id);
				if (index>=0) obstacles.splice(index,1);
				const finalBox=textBounds(item,patch);
				if (finalBox&&(options.avoidSilk||options.numberMarker||options.arrowMarker)) obstacles.push({box:finalBox,layer,id});
				const before={};
				for (const key of Object.keys(patch)) {
					before[key]=state(item,key);
					if (near(before[key],patch[key])) { delete before[key];delete patch[key]; }
				}
				if (Object.keys(patch).length) changes.push({kind,id,parent,layer,before,after:patch});
			}
		}
		return {doc:data.doc,changes,markers,relocated,rotated,count:data.records.length,locked:data.locked,lockedLabels:data.lockedLabels,unplaced,conflicts,unresolved,warnings};
	}
	api(kind) {
		if (kind==='line') return this.eda.pcb_PrimitiveLine;
		if (kind==='fill') return this.eda.pcb_PrimitiveFill;
		return kind==='attribute'?this.eda.pcb_PrimitiveAttribute:this.eda.pcb_PrimitiveString;
	}
	async createMarker(marker) {
		const api=this.api(marker.kind);
		if (!api?.create || !api.delete) throw new Error('当前客户端不支持创建并撤回丝印标记。');
		const {layer,x,y,text,size,stroke,source}=marker;
		if (layer!==3&&layer!==4) throw new Error('标记只能写入顶层或底层丝印。');
		const result=await required(marker.kind==='fill'?'创建箭头丝印':'创建序号丝印',()=>marker.kind==='fill'
			? api.create(layer,this.eda.pcb_MathPolygon.createPolygon(source),'',0,0,false)
			: api.create(layer,x,y,text,'default',size,stroke,5,0,false,0,layer===4,false));
		const id=result?.getState_PrimitiveId();
		if (!id) throw new Error('创建丝印标记失败。');
		return {kind:marker.kind,id,layer,created:true};
	}

	async apply(plan) {
		if (!plan.changes.length) return 0;
		await this.assert(plan.doc);
		// Read every original before any write; reject changes since preview.
		for(const c of plan.changes) {
			const current=await required('回读丝印图元',()=>this.api(c.kind).get(c.id));
			if(!current || current.getState_Layer()!==c.layer || current.getState_PrimitiveLock() || Object.entries(c.before).some(([k,v])=>!near(state(current,k),v))) throw new Error('图元已被修改或锁定，请重新预览。');
			if(c.parent && (current.getState_ParentPrimitiveId()!==c.parent || (await this.eda.pcb_PrimitiveComponent.get(c.parent))?.getState_PrimitiveLock())) throw new Error('器件归属或锁定状态已变化，请重新预览。');
		}
		const previous = this.load();
		const journal={doc:plan.doc,changes:[],time:new Date().toISOString()};
		let started = false;
		try {
			for(const c of plan.changes) {
				await this.assert(plan.doc); journal.changes.push(c);this.save(journal);started = true;
				if(!await required('写入丝印调整',()=>this.api(c.kind).modify(c.id,c.after))) throw new Error(`修改失败：${c.id}`);
				const fresh=await required('回读丝印图元',()=>this.api(c.kind).get(c.id));
				if(!fresh || Object.entries(c.after).some(([k,v])=>!near(state(fresh,k),v))) throw new Error(`回读不一致：${c.id}`);
			}
			for (const marker of plan.markers??[]) {
				await this.assert(plan.doc);
				const change=await this.createMarker(marker);
				journal.changes.push(change);
				this.save(journal);
				const snapshotKey=this.snapshotKey(plan.doc);
				const snapshot=this.storage.getItem(snapshotKey);
				if (snapshot) {
					const record=JSON.parse(snapshot);
					record.added.push(change);
					this.storage.setItem(snapshotKey,JSON.stringify(record));
				}
				if (marker.kind==='string') {
					const numbers=this.numbers(plan.doc);
					numbers.set(change.id,marker.text);
					this.storage.setItem(this.numberKey(plan.doc),JSON.stringify([...numbers]));
				}
			}
		} catch(error) {
			if (!started) throw error;
			try {
				await this.restore();
				this.save(previous);
			} catch(restoreError) { throw new Error(`${error.message}；恢复未完成：${restoreError.message}。请返回原 PCB 后撤回。`); }
			throw new Error(`${error.message}；已恢复本次记录中的修改。`);
		}
		return plan.changes.length;
	}
	async restore() {
		const record=this.load(); if(!record?.changes?.length) return 0;
		await this.assert(record.doc);let restored=0;
		while(record.changes.length) {
			await this.assert(record.doc);const c=record.changes.at(-1);const current=await required('回读丝印图元',()=>this.api(c.kind).get(c.id));
			if (c.created) {
				if (current && !await required('删除丝印标记',()=>this.api(c.kind).delete(c.id))) throw new Error('撤回丝印标记失败：'+c.id);
				if (c.kind==='string') {
					const numbers=this.numbers(record.doc);
					numbers.delete(c.id);
					this.storage.setItem(this.numberKey(record.doc),JSON.stringify([...numbers]));
				}
				record.changes.pop();
				this.save(record);
				restored++;
				continue;
			}
			if(!current) throw new Error(`图元 ${c.id} 已不存在，记录保留。`);
			if(Object.entries(c.before).some(([k,v])=>!near(state(current,k),v))) {
				if(!await required('撤回丝印调整',()=>this.api(c.kind).modify(c.id,c.before))) throw new Error(`恢复失败：${c.id}`);
				const fresh=await required('回读丝印图元',()=>this.api(c.kind).get(c.id));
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
