// Optional browser test; PLAYWRIGHT_MODULE can point to an externally installed module.
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=path.resolve(process.env.SILKSCREEN_TEST_ROOT||process.cwd());
const server=createServer(async(req,res)=>{try{const name=path.resolve(root,'.'+new URL(req.url,'http://localhost').pathname);if(!name.startsWith(root+path.sep)){res.writeHead(403);return res.end();}res.setHeader('Content-Type',name.endsWith('.js')?'text/javascript':'text/html');res.end(await readFile(name));}catch{res.writeHead(404);res.end();}});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser;
try {
 browser=await chromium.launch({executablePath:process.env.BROWSER_EXECUTABLE||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
 const page=await browser.newPage({viewport:{width:820,height:1100}});const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.addInitScript(()=>{
  const wrap=o=>new Proxy(o,{get(t,k){if(String(k).startsWith('getState_')){const p=k.slice(9);return()=>t[p[0].toLowerCase()+p.slice(1)];}return t[k];}});
  window.attributes=[wrap({primitiveId:'ref',parentPrimitiveId:'c',layer:3,key:'Designator',value:'R1',valueVisible:true,keyVisible:false,x:100,y:100,fontSize:40,lineWidth:6,rotation:0,alignMode:5,primitiveLock:false}),wrap({primitiveId:'name',parentPrimitiveId:'c',layer:3,key:'Name',value:'10K',valueVisible:true,keyVisible:false,x:100,y:50,fontSize:40,lineWidth:6,rotation:0,alignMode:5,primitiveLock:false})];
  window.component=wrap({primitiveId:'c',layer:1,primitiveLock:false,getAllPins:async()=>[{getState_PrimitiveId:()=> 'pin'}]});
  window.layers=[{id:3,transparency:10,layerStatus:1},{id:4,transparency:0,layerStatus:2}];
  window.eda={dmt_SelectControl:{getCurrentDocumentInfo:async()=>({documentType:3,uuid:'pcb',tabId:'tab'})},pcb_SelectControl:{getAllSelectedPrimitives_PrimitiveId:async()=>['c']},pcb_PrimitiveComponent:{getAll:async()=>[window.component],get:async()=>window.component},pcb_PrimitiveAttribute:{getAll:async()=>window.attributes,get:async id=>window.attributes.find(a=>a.primitiveId===id),modify:async(id,p)=>Object.assign(window.attributes.find(a=>a.primitiveId===id),p)},pcb_PrimitiveString:{getAll:async()=>[]},pcb_Primitive:{getPrimitivesBBox:async()=>({minX:50,maxX:150,minY:50,maxY:150})},pcb_Layer:{getAllLayers:async()=>window.layers,modifyLayer:async(id,p)=>{Object.assign(window.layers.find(l=>l.id===id),p);return true;},setLayerVisible:async id=>{window.layers.find(l=>l.id===id).layerStatus=1;return true;},setLayerInvisible:async id=>{window.layers.find(l=>l.id===id).layerStatus=2;return true;}},pcb_Drc:{check:async()=>[]}};
 });
 await page.goto(`http://127.0.0.1:${server.address().port}/iframe/silkscreen.html`);
 const waitForStatus = text => page.waitForFunction(value => {
  return document.querySelector('#status').textContent.includes(value)
   && !document.querySelector('#execute').disabled;
 }, text);
 const fontSize = () => page.evaluate(() => window.attributes[0].fontSize);
 assert.deepEqual(await page.locator('header button').allTextContents(), ['执行', '撤回']);
 assert.deepEqual(await page.locator('#lockSilk, #unlockSilk, #clearNumbers').allTextContents(), ['锁定所有丝印', '一键解锁所有丝印', '一键清除已添加的序号']);
 assert.deepEqual(await page.locator('section:last-of-type button').allTextContents(), ['保存当前丝印', '恢复已保存的丝印']);
 await page.locator('#position').selectOption('top');
 assert.equal(await page.locator('#secondary option[value=top]').isDisabled(), true);
 await page.locator('#secondary').selectOption('left');
 await page.locator('#secondary').selectOption('keep');
 await page.locator('#position').selectOption('keep');
 assert.equal(await page.locator('#lockComponents').isChecked(), false);
 assert.equal(await page.locator('#undo').isDisabled(), true);
 await page.locator('#unit').selectOption('mm');
 assert.ok(Math.abs(Number(await page.locator('#fontSize').inputValue())-1.016)<1e-10);
 await page.locator('#unit').selectOption('mil');
 for (const id of ['numberMarker','arrowMarker','avoidPads','avoidSilk','avoidBody']) assert.equal(await page.locator('#'+id).count(),1);
 await page.locator('#gap').fill('5.9');
 await page.locator('#execute').click();
 await waitForStatus('至少为 6 mil');
 await page.locator('#gap').fill('6');
 await page.locator('#saveSnapshot').click();
 await page.waitForFunction(() => document.querySelector('#snapshotStatus').textContent.includes('已保存当前 PCB 的 2 项'));
 for (const id of ['avoidPads','avoidSilk','avoidBody']) await page.locator('#'+id).uncheck();
 await page.evaluate(() => {
  window.eda.pcb_PrimitiveArc = {getAll: async () => { throw new Error('Not implemented'); }};
 });
 await page.locator('#avoidSilk').check();
 await page.locator('#execute').click();
 await waitForStatus('已调整 2 个丝印文字');
 assert.match(await page.locator('#summary').textContent(), /本次检查不完整.*丝印线条或图案/);
 await page.locator('#avoidSilk').uncheck();
 assert.match(await page.locator('#status').textContent(), /保存工程/);
 assert.equal(await fontSize(), 40);
 await page.locator('#lineWidth').fill('6.5');
 await page.locator('#fontSize').fill('42');
 await page.locator('#execute').click();
 await waitForStatus('已调整 2 个丝印文字');
 assert.equal(await fontSize(), 42);
 await page.locator('#execute').click();
 await waitForStatus('当前丝印已符合设置');
 assert.equal(await page.locator('#undo').isEnabled(), true);
 await page.locator('#undo').click();
 await waitForStatus('已撤回最近一次调整');
 assert.equal(await fontSize(), 40);
 assert.equal(await page.locator('#undo').isDisabled(), true);
 await page.locator('#fontSize').fill('20');
 await page.locator('#lineWidth').fill('2');
 await page.locator('#lineWidth').press('Tab');
 assert.equal(Number(await page.locator('#lineWidth').inputValue()),3);
 await page.locator('#fontSize').fill('35');
 await page.locator('#execute').click();
 await waitForStatus('已调整 2 个丝印文字');
 assert.equal(Number(await page.locator('#fontSize').inputValue()),20);
 assert.equal(await fontSize(),20);
 assert.equal(await page.evaluate(()=>window.attributes[0].lineWidth),3);
 await page.evaluate(() => {
  window.eda.pcb_PrimitiveComponent.modify = async (_id, patch) => Object.assign(window.component, patch);
 });
 await page.locator('#lockSilk').click();
 await page.waitForFunction(() => document.querySelector('#lockStatus').textContent.includes('已锁定 2 个丝印图元'));
 assert.deepEqual(await page.evaluate(() => [window.attributes[0].primitiveLock, window.component.primitiveLock]), [true, false]);
 assert.equal(await page.locator('#undo').isEnabled(), true);
 await page.evaluate(() => { window.component.primitiveLock = true; });
 await page.locator('#lockComponents').check();
 await page.locator('#unlockSilk').click();
 await page.waitForFunction(() => document.querySelector('#lockStatus').textContent.includes('已解锁 2 个丝印图元、1 个元件'));
 assert.deepEqual(await page.evaluate(() => [window.attributes[0].primitiveLock, window.component.primitiveLock]), [false, false]);
 await page.evaluate(() => {
  const numbers = new Map([
   ['legacy', {getState_Text: () => '#1', getState_Layer: () => 3, getState_PrimitiveLock: () => false}],
   ['manual', {getState_Text: () => '#1', getState_Layer: () => 3, getState_PrimitiveLock: () => false}],
  ]);
  window.eda.pcb_PrimitiveString.get = async id => numbers.get(id);
  window.eda.pcb_PrimitiveString.delete = async id => numbers.delete(id);
  const journal = JSON.parse(localStorage.getItem('pcb-silk-journal-v1'));
  journal.changes.push({kind: 'string', id: 'legacy', created: true});
  localStorage.setItem('pcb-silk-journal-v1', JSON.stringify(journal));
 });
 await page.locator('#clearNumbers').click();
 await page.waitForFunction(() => document.querySelector('#lockStatus').textContent.includes('已清除 1 个序号标记'));
 assert.deepEqual(await page.evaluate(async () => [
  !!await window.eda.pcb_PrimitiveString.get('legacy'),
  !!await window.eda.pcb_PrimitiveString.get('manual'),
 ]), [false, true]);
 await page.locator('#restoreSnapshot').click();
 await page.waitForFunction(() => document.querySelector('#snapshotStatus').textContent.includes('已恢复 2 项'));
 assert.equal(await fontSize(), 40);
 assert.equal(await page.evaluate(()=>window.attributes[0].lineWidth),6);
 assert.deepEqual(errors, []);
 console.log('PASS browser: execute, undo, lock, unlock, component option and tracked number cleanup');
} finally {await browser?.close();await new Promise(resolve=>server.close(resolve));}
