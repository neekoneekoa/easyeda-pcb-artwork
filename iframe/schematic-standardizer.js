const samePoint = (a, b) => a.x === b.x && a.y === b.y;
const pinKey = pin => JSON.stringify([pin.pinNumber, pin.pinName]);
function sourceValue(result) {
	if (!result?.ok)
		throw new Error(result?.error?.message || '源数据操作失败。');
	return result.value;
}

export function samePinout(before, after) {
	if (!before.length || !after || before.length !== after.length)
		return false;
	const keys = new Set(before.map(pinKey));
	return keys.size === before.length
		&& new Set(before.map(pin => pin.pinNumber)).size === before.length
		&& new Set(after.map(pinKey)).size === keys.size && after.every(pin => keys.has(pinKey(pin)));
}

function segments(item) {
	const line = item.getState_Line();
	const paths = Array.isArray(line[0]) ? line : [line];
	return paths.flatMap((path) => {
		const edges = [];
		for (let i = 2; i + 1 < path.length; i += 2) {
			edges.push([{ x: path[i - 2], y: path[i - 1] }, { x: path[i], y: path[i + 1] }]);
		}
		return edges;
	});
}

const box = ([a, b]) => [Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y)];
const intersects = ([a, b, c, d], [e, f, g, h]) => a <= g && e <= c && b <= h && f <= d;
const onBox = (point, bounds) => intersects(box([point, point]), bounds);

export function canBridge(oldPin, newPin, edges, otherPins, body) {
	const distance = Math.abs(oldPin.x - newPin.x) + Math.abs(oldPin.y - newPin.y);
	if (!Number.isFinite(distance) || distance === 0 || distance > 30
		|| (oldPin.x !== newPin.x && oldPin.y !== newPin.y) || !body) {
		return false;
	}
	const route = box([oldPin, newPin]);
	if (intersects(route, [body.minX, body.minY, body.maxX, body.maxY]))
		return false;
	if (otherPins.some(pin => onBox(pin, route)))
		return false;
	let anchors = 0;
	for (const edge of edges) {
		const intersection = box(edge);
		if (!intersects(route, intersection))
			continue;
		if (!edge.some(point => samePoint(point, oldPin)))
			return false;
		const overlap = [
			Math.max(route[0], intersection[0]),
			Math.max(route[1], intersection[1]),
			Math.min(route[2], intersection[2]),
			Math.min(route[3], intersection[3]),
		];
		if (overlap[0] !== overlap[2] || overlap[1] !== overlap[3])
			return false;
		anchors++;
	}
	return anchors === 1;
}

export class SchematicStandardizer {
	constructor(api, storage) {
		this.api = api;
		this.storage = storage;
	}

	async document() {
		const doc = await this.api.dmt_SelectControl.getCurrentDocumentInfo();
		if (doc?.documentType !== 1 || !doc.parentProjectUuid || !doc.uuid || !doc.tabId) {
			throw new Error('请先打开普通原理图图页。');
		}
		const page = await this.api.dmt_Schematic.getSchematicPageInfo(doc.uuid);
		const schematic = page && await this.api.dmt_Schematic.getSchematicInfo(page.parentSchematicUuid);
		if (!page?.name || !schematic?.name || schematic.parentProjectUuid !== doc.parentProjectUuid) {
			throw new Error('无法确认当前原理图图页。');
		}
		return { projectId: doc.parentProjectUuid, schematicName: schematic.name, pageName: page.name, uuid: doc.uuid, tabId: doc.tabId };
	}

	async assert(doc) {
		const current = await this.document();
		if (!Object.keys(doc).every(key => current[key] === doc[key]))
			throw new Error('原理图已切换或改名，请回到原图页。');
	}

	key(doc) { return `pcb-artwork-sch-v1:${doc.projectId}:${doc.uuid}`; }
	load(doc) { return JSON.parse(this.storage.getItem(this.key(doc)) || 'null'); }
	save(doc, batch) { this.storage.setItem(this.key(doc), JSON.stringify(batch)); }

	async nets(doc) {
		await this.assert(doc);
		if (!(await this.api.sch_Document.waitForAllDocsConsistent({ timeoutMs: 12000 }))?.ok) {
			throw new Error('原理图尚未同步，请稍后重试。');
		}
		const data = JSON.parse(await this.api.sch_Netlist.getNetlist('JLCEDA'));
		await this.assert(doc);
		if (data.projectId !== doc.projectId || !data.components)
			throw new Error('无法核对当前工程的网表。');
		return data.components;
	}

	async geometry(doc, primitiveId) {
		const { projectId, schematicName, pageName } = doc;
		return sourceValue(await this.api.sch_SourcePin.getGeometry({ projectId, schematicName, pageName, primitiveId }));
	}

	async selection() {
		const api = this.api;
		const components = await api.sch_PrimitiveComponent.getAll('part', false);
		const ids = new Set(await api.sch_SelectControl.getAllSelectedPrimitives_PrimitiveId());
		return components.filter(component => ids.has(component.getState_PrimitiveId()));
	}

	async readSample(doc, component) {
		const device = component?.getState_Component();
		if (!device?.uuid || !device.libraryUuid)
			throw new Error('无法识别样板的库器件，请重新选择。');
		const target = await this.api.lib_Device.get(device.uuid, device.libraryUuid);
		if (target?.uuid !== device.uuid || target.libraryUuid !== device.libraryUuid
			|| !target.name || !target.symbol?.uuid || !target.symbol.libraryUuid) {
			throw new Error('无法从对应库读取样板器件。');
		}
		const symbol = component.getState_Symbol();
		const footprint = component.getState_Footprint();
		if (symbol?.uuid !== target.symbol.uuid || symbol.libraryUuid !== target.symbol.libraryUuid
			|| footprint?.uuid !== target.footprint?.uuid || footprint?.libraryUuid !== target.footprint?.libraryUuid) {
			throw new Error('样板的符号或封装与库器件不一致，请使用库引用完整的器件。');
		}
		const sample = {
			id: component.getState_PrimitiveId(),
			ref: component.getState_Designator(),
			uniqueId: component.getState_UniqueId(),
			libraryUuid: target.libraryUuid,
			uuid: target.uuid,
			name: target.name,
			subPart: component.getState_SubPartName(),
		};
		await this.assert(doc);
		return { sample, target };
	}

	async captureSample() {
		const doc = await this.document();
		const selected = await this.selection();
		if (selected.length !== 1)
			throw new Error('请只选中一个普通原理图器件作为样板。');
		const { sample } = await this.readSample(doc, selected[0]);
		return { doc, sample };
	}

	async preview(source) {
		const api = this.api;
		const doc = source?.doc || await this.document();
		let replacement;
		let library;
		if (source) {
			await this.assert(doc);
			const component = await api.sch_PrimitiveComponent.get(source.sample.id);
			replacement = await this.readSample(doc, component);
			if (JSON.stringify(replacement.sample) !== JSON.stringify(source.sample)) {
				throw new Error('样板器件已变化，请重新取样。');
			}
		}
		else {
			library = await api.lib_LibrariesList.getSystemLibraryUuid();
			if (!library)
				throw new Error('无法访问嘉立创EDA系统库。');
		}
		const netlist = await this.nets(doc);
		const selected = await this.selection();
		if (!selected.length)
			throw new Error('请先选中要操作的原理图器件。');
		const wires = await api.sch_PrimitiveWire.getAll();
		const rows = [];
		for (const component of selected) {
			const id = component.getState_PrimitiveId();
			const ref = component.getState_Designator();
			const uniqueId = component.getState_UniqueId();
			const record = { id, ref, uniqueId, x: component.getState_X(), y: component.getState_Y() };
			rows.push(record);
			try {
				if (id === replacement?.sample.id)
					throw new Error('样板器件已跳过');
				if (!uniqueId || netlist[uniqueId]?.props?.Designator !== ref)
					throw new Error('无法通过唯一 ID 核对原网表');
				let target = replacement?.target;
				if (!target) {
					const part = String(component.getState_SupplierId() || '').trim().toUpperCase();
					if (!/^C\d+$/.test(part))
						throw new Error('缺少可精确匹配的立创料号');
					const candidates = await api.lib_Device.getByLcscIds(part, library, true);
					if (candidates.length !== 1)
						throw new Error('系统库匹配结果不唯一或为空');
					target = candidates[0];
				}
				const old = component.getState_Component();
				const subPart = component.getState_SubPartName();
				if (old?.uuid === target.uuid && old.libraryUuid === target.libraryUuid)
					throw new Error('已使用目标库器件');
				const footprint = component.getState_Footprint();
				if (replacement) {
					if ((subPart || '') !== (replacement.sample.subPart || ''))
						throw new Error('样板与待替换器件的子部件不一致');
					if (footprint?.uuid !== target.footprint?.uuid || footprint?.libraryUuid !== target.footprint?.libraryUuid) {
						record.footprintChange = [footprint?.name || '未命名或无封装', target.footprint?.name || '未命名或无封装'];
					}
				}
				else if (!footprint?.name || footprint.name !== target.footprint?.name) {
					throw new Error('封装无法确认一致');
				}
				const symbol = await api.lib_Symbol.getGeometry(target.symbol.uuid, target.symbol.libraryUuid, subPart || undefined);
				const pins = await this.geometry(doc, id);
				if (!samePinout(pins, symbol?.pins))
					throw new Error('新旧引脚编号或名称不一致');
				const pinInfo = netlist[uniqueId]?.pinInfoMap;
				if (!pinInfo || !pins.every(pin => Object.hasOwn(pinInfo, pin.pinNumber)))
					throw new Error('原网表的引脚记录不完整');
				record.pins = pins.map((pin) => {
					const net = pinInfo[pin.pinNumber]?.net || '';
					const anchors = wires.flatMap(wire =>
						segments(wire).filter(edge => edge.some(point => samePoint(point, pin))).map(edge => ({ id: wire.getState_PrimitiveId(), edge, net: wire.getState_Net() })),
					);
					return { ...pin, net, anchor: anchors.length === 1 ? anchors[0] : null };
				});
				record.target = { libraryUuid: target.libraryUuid, name: target.name };
				record.targetUuid = target.uuid;
			}
			catch (error) { record.message = error.message; }
		}
		await this.assert(doc);
		return { doc, rows, ...(source && { source }) };
	}

	async standardize(plan) {
		const fresh = await this.preview(plan.source);
		if (JSON.stringify(fresh) !== JSON.stringify(plan))
			throw new Error('原理图、选择或库匹配已变化，请重新预览。');
		const { doc, rows } = fresh;
		const previous = this.load(doc);
		if (previous?.pending?.length)
			throw new Error('请先完成上次的连接检查并确认结果。');
		const batch = { doc, pending: [], notes: [] };
		const { projectId, schematicName, pageName } = doc;
		for (const row of rows.filter(item => item.target)) {
			await this.assert(doc);
			batch.pending.push({ ...row, state: 'writing' });
			this.save(doc, batch);
			const result = await this.api.sch_SourcePrimitiveComponent.replace({
				projectId,
				schematicName,
				pageName,
				primitiveId: row.id,
				...row.target,
			});
			const pending = batch.pending.at(-1);
			if (result?.ok && result.value?.primitiveId && (!plan.source || result.value.designator === row.ref)) {
				pending.state = 'replaced';
				pending.id = result.value.primitiveId;
			}
			else {
				pending.state = 'uncertain';
				batch.notes.push({ ...row, message: result?.error?.message || '无法确认替换结果或位号' });
				this.save(doc, batch);
				break;
			}
			this.save(doc, batch);
		}
		return batch;
	}

	async reconnect(doc) {
		const batch = this.load(doc);
		if (!batch?.pending.length)
			throw new Error('当前图页没有待检查的替换记录。');
		const api = this.api;
		const { projectId, schematicName, pageName } = doc;
		const identity = { projectId, schematicName, pageName };
		let restored = 0;
		const issues = [...batch.notes];
		for (const row of batch.pending) {
			if (row.state !== 'replaced') {
				issues.push({ ...row, message: '替换结果待人工确认。' });
				continue;
			}
			const pins = await this.geometry(doc, row.id);
			for (const oldPin of row.pins) {
				const pin = pins.find(item => pinKey(item) === pinKey(oldPin));
				const issue = message => issues.push({
					ref: row.ref,
					x: pin?.x ?? oldPin.x,
					y: pin?.y ?? oldPin.y,
					message: `引脚 ${oldPin.pinNumber}（原网络 ${oldPin.net || '未连接'}）${message}`,
				});
				const nets = await this.nets(doc);
				const newRecord = nets[row.uniqueId];
				const current = newRecord?.pinInfoMap?.[oldPin.pinNumber];
				if (!pin || !current || newRecord.props?.Designator !== row.ref) {
					issue('无法确认引脚对应关系。');
					continue;
				}
				if ((current.net || '') === oldPin.net)
					continue;
				if (!oldPin.net || current.net || !oldPin.anchor || oldPin.anchor.net !== oldPin.net) {
					issue('连接有变化，请人工核对。');
					continue;
				}
				const wires = await api.sch_PrimitiveWire.getAll();
				const original = wires.find(wire => wire.getState_PrimitiveId() === oldPin.anchor.id);
				const anchorStillExists = original?.getState_Net() === oldPin.net && segments(original).some(edge =>
					edge.every((point, index) => samePoint(point, oldPin.anchor.edge[index])),
				);
				const components = await api.sch_PrimitiveComponent.getAll(undefined, false);
				const others = [];
				let complete = true;
				for (const component of components) {
					const id = component.getState_PrimitiveId();
					const endpoints = await component.getAllPins();
					if (!endpoints?.length)
						complete = false;
					for (const endpoint of endpoints || []) {
						if (id === row.id && endpoint.getState_PinNumber() === pin.pinNumber) {
							if (endpoint.getState_NoConnected())
								complete = false;
						}
						else {
							others.push({ x: endpoint.getState_X(), y: endpoint.getState_Y() });
						}
					}
				}
				const buses = await api.sch_PrimitiveBus.getAll();
				if (!complete || buses.length || !anchorStillExists
					|| !canBridge(oldPin, pin, wires.flatMap(segments), others, pin.bodyBBox)) {
					issue('原线端点、补线空间或图页条件无法确认。');
					continue;
				}
				await this.assert(doc);
				const wire = sourceValue(await api.sch_SourcePrimitiveWire.add({
					...identity,
					line: [oldPin.x, oldPin.y, pin.x, pin.y],
				}));
				try {
					const verified = await this.nets(doc);
					const after = verified[row.uniqueId]?.pinInfoMap?.[pin.pinNumber];
					if (after?.net !== oldPin.net || !sameOtherNetworks(nets, verified, row.uniqueId, pin.pinNumber)) {
						throw new Error('网表回读发现连接变化。');
					}
					restored++;
				}
				catch {
					sourceValue(await api.sch_SourcePrimitiveWire.remove({ ...identity, primitiveId: wire.primitiveId }));
					issue('补线未通过网表回读，已移除。');
				}
			}
		}
		this.save(doc, { ...batch, issues });
		return { restored, issues };
	}
}

function sameOtherNetworks(before, after, changedRef, changedPin) {
	if (Object.keys(before).length !== Object.keys(after).length)
		return false;
	return Object.entries(before).every(([id, comp]) => {
		const pins = comp.pinInfoMap || {};
		const observed = after[id]?.pinInfoMap;
		return after[id] && Object.keys(pins).length === Object.keys(observed || {}).length
			&& Object.entries(pins).every(([number, pin]) =>
				(id === changedRef && number === changedPin) || (pin.net || '') === (observed?.[number]?.net || ''),
			);
	});
}
