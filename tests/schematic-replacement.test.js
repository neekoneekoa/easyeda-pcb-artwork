import assert from 'node:assert/strict';
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test';
import { SchematicStandardizer } from '../iframe/schematic-standardizer.js';

function fixture() {
	const pin = { pinNumber: '1', pinName: 'IN', x: 10, y: 20 };
	const device = {
		uuid: 'new-device',
		libraryUuid: 'library',
		name: 'Sample Device',
		symbol: { uuid: 'new-symbol', libraryUuid: 'library' },
		footprint: { uuid: 'new-package', libraryUuid: 'library', name: 'SOIC' },
	};
	const state = { ids: ['sample'], page: 'page', oldPin: pin, designator: 'U2' };
	const sample = {
		getState_Component: () => device,
		getState_Symbol: () => device.symbol,
		getState_Footprint: () => device.footprint,
		getState_PrimitiveId: () => 'sample',
		getState_Designator: () => 'U1',
		getState_UniqueId: () => 'sample-link',
		getState_SubPartName: () => undefined,
		getState_X: () => 0,
		getState_Y: () => 0,
	};
	const old = {
		...sample,
		getState_Component: () => ({ uuid: 'old-device', libraryUuid: 'library' }),
		getState_Footprint: () => ({ uuid: 'old-package', libraryUuid: 'library', name: 'DIP' }),
		getState_PrimitiveId: () => 'old',
		getState_Designator: () => state.designator,
		getState_UniqueId: () => 'old-link',
	};
	const writes = [];
	const api = {
		dmt_SelectControl: { getCurrentDocumentInfo: async () => ({ documentType: 1, parentProjectUuid: 'project', uuid: state.page, tabId: 'tab' }) },
		dmt_Schematic: {
			getSchematicPageInfo: async () => ({ name: state.page, parentSchematicUuid: 'schematic' }),
			getSchematicInfo: async () => ({ name: 'Sheet', parentProjectUuid: 'project' }),
		},
		sch_Document: { waitForAllDocsConsistent: async () => ({ ok: true }) },
		sch_Netlist: { getNetlist: async () => JSON.stringify({
			projectId: 'project',
			components: { 'old-link': { props: { Designator: state.designator }, pinInfoMap: { 1: { net: 'INPUT' } } } },
		}) },
		lib_Device: { get: async (uuid, libraryUuid) => uuid === device.uuid && libraryUuid === device.libraryUuid ? device : undefined },
		lib_Symbol: { getGeometry: async () => ({ pins: [pin] }) },
		sch_PrimitiveComponent: { getAll: async () => [sample, old], get: async id => id === 'sample' ? sample : undefined },
		sch_SelectControl: { getAllSelectedPrimitives_PrimitiveId: async () => state.ids },
		sch_PrimitiveWire: { getAll: async () => [] },
		sch_SourcePin: { getGeometry: async () => ({ ok: true, value: [state.oldPin] }) },
		sch_SourcePrimitiveComponent: { replace: async (request) => {
			writes.push(request);
			return { ok: true, value: { primitiveId: 'new', designator: 'U2' } };
		} },
	};
	const storage = new Map();
	const service = new SchematicStandardizer(api, { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value) });
	return { service, state, writes, device };
}

test('uses the selected sample library device and snapshots the destination network', async () => {
	const { service, state, writes } = fixture();
	const source = await service.captureSample();
	state.ids = ['old', 'sample'];
	const plan = await service.preview(source);
	assert.match(plan.rows[0].message, /样板器件已跳过/);
	assert.deepEqual(plan.rows[1].footprintChange, ['DIP', 'SOIC']);
	assert.equal(plan.rows[1].pins[0].net, 'INPUT');
	assert.equal(writes.length, 0);
	const batch = await service.standardize(plan);
	assert.deepEqual(writes, [{ projectId: 'project', schematicName: 'Sheet', pageName: 'page', primitiveId: 'old', libraryUuid: 'library', name: 'Sample Device' }]);
	assert.equal(batch.pending[0].id, 'new');
	assert.equal(batch.pending[0].ref, 'U2');
	assert.equal(service.load(source.doc).pending[0].pins[0].net, 'INPUT');
});

test('blocks a different page and a stale destination preview', async () => {
	const { service, state, writes } = fixture();
	const source = await service.captureSample();
	state.ids = ['old'];
	const plan = await service.preview(source);
	state.page = 'other-page';
	await assert.rejects(service.standardize(plan), /图已切换/);
	state.page = 'page';
	state.designator = 'U3';
	await assert.rejects(service.standardize(plan), /重新预览/);
	assert.equal(writes.length, 0);
});

test('skips an incompatible pinout and rejects a changed sample', async () => {
	const { service, state, writes, device } = fixture();
	const source = await service.captureSample();
	state.ids = ['old'];
	state.oldPin = { ...state.oldPin, pinName: 'OUT' };
	const plan = await service.preview(source);
	assert.match(plan.rows[0].message, /引脚编号或名称不一致/);
	assert.equal(plan.rows[0].target, undefined);
	device.name = 'Renamed Sample';
	await assert.rejects(service.standardize(plan), /重新取样/);
	assert.equal(writes.length, 0);
});
