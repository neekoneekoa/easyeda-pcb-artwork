// Optional browser test; PLAYWRIGHT_MODULE can point to an externally installed module.
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE||'playwright');
const root=process.cwd();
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
 await page.locator('#unit').selectOption('mm');assert.ok(Math.abs(Number(await page.locator('#fontSize').inputValue())-.762)<1e-6);
 await page.locator('#auto').click();await page.waitForFunction(()=>!document.querySelector('#apply').disabled);
 await page.locator('#apply').click();await page.waitForFunction(()=>document.querySelector('#status').textContent.startsWith('已修改'));
 assert.equal(await page.evaluate(()=>window.attributes[1].valueVisible),false);assert.equal(await page.evaluate(()=>window.attributes[0].fontSize),30);
 await page.locator('#undo').click();await page.waitForFunction(()=>document.querySelector('#status').textContent.startsWith('已恢复'));
 assert.equal(await page.evaluate(()=>window.attributes[1].valueVisible),true);
 await page.locator('#hide').click();await page.waitForFunction(()=>window.layers[0].layerStatus===2);
 await page.locator('#fade').click();await page.waitForFunction(()=>window.layers[0].transparency===60);
 await page.locator('#restoreView').click();await page.waitForFunction(()=>window.layers[0].transparency===10);
 await page.locator('#drc').click();await page.waitForFunction(()=>document.querySelector('#status').textContent.includes('DRC 返回空'));
 assert.deepEqual(errors,[]);await page.screenshot({path:'build/dist/silkscreen-preview.png',fullPage:true});
 console.log('PASS browser: unit switching, auto preview/apply/undo, hide/fade/restore and DRC display; no page errors');
} finally {await browser?.close();await new Promise(resolve=>server.close(resolve));}
