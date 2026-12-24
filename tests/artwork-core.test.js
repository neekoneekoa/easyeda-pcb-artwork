import test from 'node:test';
import assert from 'node:assert/strict';
import { quantize, paint, flood, shade, rectangles, geometry, MIL_PER_MM, validateDesign } from '../iframe/artwork-core.js';

test('luminance thresholds, transparent pixels and invalid thresholds', () => {
	assert.deepEqual([...quantize(Uint8Array.from([0,0,0,255,90,90,90,255,160,160,160,255,255,255,255,255,255,255,255,0]))], [0,1,2,3,0]);
	assert.throws(() => quantize([], [128,64,192]));
});
test('brush clipping and flood preserve disconnected islands', () => {
	const pixels = new Uint8Array(25); paint(pixels,5,5,0,0,1,3);
	assert.equal(pixels.filter(v => v === 3).length,3);
	const split = Uint8Array.from([0,1,0,0,1,0,0,1,0]);
	flood(split,3,3,0,0,2); assert.deepEqual([...split],[2,1,0,2,1,0,2,1,0]);
});
test('run merging reconstructs sparse masks exactly, with no overlap', () => {
	let seed = 42;
	for (let run = 0; run < 40; run++) {
		const pixels = Uint8Array.from({ length: 19 * 13 }, () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed % 4; });
		for (const value of [0,1,2,3]) {
			const restored = new Uint8Array(pixels.length);
			for (const r of rectangles(pixels,19,13,v => v === value)) for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) restored[y * 19 + x]++;
			assert.deepEqual([...restored], [...pixels].map(v => Number(v === value)));
		}
	}
});
test('shadow patterns affect only target pixels and support three styles', () => {
	const pixels = new Uint8Array(16 * 16).fill(1); pixels[0] = 2;
	for (const style of ['lines','cross','dots']) {
		const result = shade(pixels,16,16,{target:1,ink:3,background:0,style,spacing:6,thickness:2,angle:45});
		assert.equal(result[0],2); assert.ok(result.includes(3)); assert.ok(result.includes(0)); assert.equal(pixels[1],1);
	}
	assert.throws(() => shade(pixels,16,16,{ spacing:NaN,thickness:2,angle:45 }));
});
test('four processes emit copper, mask, silk and mechanical holes in correct units', () => {
	const items = geometry({width:4,height:1,pixels:Uint8Array.from([0,1,2,3]),mmWidth:40,holes:[{x:5,y:5,d:2}]},{x:100,y:50});
	assert.deepEqual(items.map(i => i.layer),[1,5,3,12]);
	assert.equal(items[0].source[0],90 * MIL_PER_MM);
	assert.equal(items[0].source[1],55 * MIL_PER_MM);
	assert.deepEqual(items[3].source,['CIRCLE',85 * MIL_PER_MM,50 * MIL_PER_MM,MIL_PER_MM]);
	const rotated = geometry({width:1,height:1,pixels:[3],mmWidth:10,holes:[]},{angle:90});
	assert.ok(Math.abs(rotated[0].source[0] + 5 * MIL_PER_MM) < 1e-8);
	assert.ok(Math.abs(rotated[0].source[1] + 5 * MIL_PER_MM) < 1e-8);
});
test('manufacturing bounds, malformed projects and complexity limits are rejected', () => {
	const design = {width:4,height:4,pixels:new Uint8Array(16),mmWidth:4,holes:[]};
	assert.throws(() => geometry(design,{minimum:2}));
	assert.throws(() => validateDesign({...design,pixels:[-1]}));
	assert.throws(() => validateDesign({...design,holes:[{x:0,y:0,d:1}]}));
	assert.throws(() => validateDesign({...design,holes:[{x:2,y:2,d:NaN}]}));
	const checker = Uint8Array.from({length:128 * 128}, (_,i) => (Math.floor(i / 128) + i % 128) % 2 ? 3 : 0);
	assert.throws(() => geometry({width:128,height:128,pixels:checker,mmWidth:40,holes:[]} ),/6000/);
});
