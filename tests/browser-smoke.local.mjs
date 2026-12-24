// Optional browser smoke: install Playwright separately or supply PLAYWRIGHT_MODULE as a file URL.
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright');
import assert from 'node:assert/strict';
const browser = await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
const page = await browser.newPage({viewport:{width:1360,height:1000}});
const errors=[];page.on('pageerror',e=>errors.push(e.message));
await page.goto('http://127.0.0.1:8766/iframe/editor.html');
await page.locator('#canvas').waitFor();
const box=await page.locator('#canvas').boundingBox();
await page.mouse.click(box.x+box.width/2,box.y+box.height/2);
assert.equal(await page.locator('#undo').isEnabled(),true);
await page.locator('#undo').click();await page.locator('#redo').click();
await page.locator('#shade').click();
await page.locator('#view').selectOption('copper');
await page.locator('#view').selectOption('art');
await page.locator('[data-tool="hole"]').click();
await page.mouse.click(box.x+box.width/2,box.y+box.height/2);
assert.match(await page.locator('#stats').textContent(),/1 个圆孔/);
await page.locator('[data-tool="removeHole"]').click();await page.mouse.click(box.x+box.width/2,box.y+box.height/2);
assert.match(await page.locator('#stats').textContent(),/0 个圆孔/);
await page.locator('#confirm').check();await page.locator('#write').click();
assert.match(await page.locator('#status').textContent(),/浏览器预览/);
// Exercise the real editor handlers with a deterministic EDA API double.
await page.evaluate(() => {
 window.mockFills = new Map(); window.mockCalls = []; window.failAt = 0;
 window.eda = {
  dmt_SelectControl:{ getCurrentDocumentInfo:async()=>({uuid:'test-pcb',tabId:'test-tab',documentType:3}) },
  pcb_MathPolygon:{createPolygon:source=>source},
  pcb_PrimitiveFill:{
   create:async(layer,polygon)=>{ if(window.failAt && window.mockCalls.length===window.failAt) throw new Error('injected failure'); const id='fill-'+(window.mockCalls.length+1);window.mockCalls.push({layer,polygon});const p={getState_PrimitiveId:()=>id};window.mockFills.set(id,p);return p; },
   get:async id=>window.mockFills.get(id),
   delete:async id=>window.mockFills.delete(id)
  }
 };
});
const project = {version:2,width:4,height:1,mmWidth:40,pixels:[0,1,2,3],holes:[{x:5,y:5,d:2}]};
await page.locator('#project').setInputFiles({name:'fixture.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(project))});
await page.waitForFunction(()=>document.querySelector('#stats').textContent.includes('4 × 1 px'));
await page.locator('#write').click();
await page.waitForFunction(()=>document.querySelector('#status').textContent.startsWith('已生成'));
assert.deepEqual(await page.evaluate(()=>window.mockCalls.map(c=>c.layer)),[1,5,3,12]);
assert.equal(await page.evaluate(()=>window.mockFills.size),4);
await page.locator('#remove').click();
await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('回读确认'));
assert.equal(await page.evaluate(()=>window.mockFills.size),0);
await page.evaluate(()=>{window.mockCalls=[];window.failAt=2;});
await page.locator('#write').click();
await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('已清理记录到'));
assert.equal(await page.evaluate(()=>window.mockFills.size),0);
console.log('PASS: mocked EDA copper/mask/silk/cutout generation, persistent IDs, removal and partial failure rollback');
await page.screenshot({path:'build/dist/editor-preview.png',fullPage:true});
assert.deepEqual(errors,[]);
console.log('PASS: browser module loading, brush, undo/redo, shadow, layer views, holes, browser-only write guard; no page errors');
await browser.close();
