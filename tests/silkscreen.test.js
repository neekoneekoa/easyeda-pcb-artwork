import test from 'node:test';
import assert from 'node:assert/strict';
import {SilkService,toMil,positionText,attrKind,fitSilkRatio} from '../iframe/silkscreen-core.js';
function fixture() {
 const store=new Map();const storage={getItem:k=>store.get(k)||null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)};
 const values=new Map();const wrap=o=>new Proxy(o,{get(target,key){ if(String(key).startsWith('getState_')){const prop=key.slice(9);return ()=>target[prop[0].toLowerCase()+prop.slice(1)];} return target[key];}});
 const attr=(id,parent,key,layer=3)=>{const o=wrap({primitiveId:id,parentPrimitiveId:parent,key,value:key==='Designator'?'R1':'10K',layer,x:100,y:100,fontSize:40,lineWidth:6,rotation:0,alignMode:5,keyVisible:false,valueVisible:true,primitiveLock:false});values.set(id,o);return o;};
 const a=attr('a','c','Designator');const b=attr('b','c','Name');const bottom=attr('bottom','d','Designator',4);
 const text=wrap({primitiveId:'s',layer:3,x:900,y:900,fontSize:40,lineWidth:6,rotation:0,alignMode:5,text:'TEST',primitiveLock:false});values.set('s',text);
 const c=wrap({primitiveId:'c',layer:1,primitiveLock:false,getAllPins:async()=>[{getState_PrimitiveId:()=> 'pin'}]});
 const d=wrap({primitiveId:'d',layer:2,primitiveLock:false,getAllPins:async()=>[{getState_PrimitiveId:()=> 'pin2'}]});
 let selected=['c'];let tab='tab';let failAt=0;let calls=0;
 const apiFor=list=>({getAll:async()=>list,get:async id=>values.get(id),modify:async(id,p)=>{calls++;if(calls===failAt)throw new Error('injected');Object.assign(values.get(id),p);return values.get(id);}});
 const layers=[{id:3,transparency:10,layerStatus:1},{id:4,transparency:20,layerStatus:2}];
 const eda={dmt_SelectControl:{getCurrentDocumentInfo:async()=>({uuid:'pcb',tabId:tab,documentType:3})},pcb_SelectControl:{getAllSelectedPrimitives_PrimitiveId:async()=>selected},pcb_PrimitiveComponent:{getAll:async()=>[c,d],get:async id=>id==='c'?c:d},pcb_PrimitiveAttribute:apiFor([a,b,bottom]),pcb_PrimitiveString:apiFor([text]),pcb_Primitive:{getPrimitivesBBox:async()=>({minX:50,maxX:150,minY:50,maxY:150})},pcb_Layer:{getAllLayers:async()=>layers,modifyLayer:async(id,p)=>{Object.assign(layers.find(l=>l.id===id),p);return true;},setLayerVisible:async id=>{layers.find(l=>l.id===id).layerStatus=1;return true;},setLayerInvisible:async id=>{layers.find(l=>l.id===id).layerStatus=2;return true;}}};
 const options={scope:'selected',side:'top',roles:['designator','name','string'],resize:true,fontSize:42,lineWidth:6.5,unit:'mil',gap:10,position:'keep',designator:'keep',name:'keep'};
 return {s:new SilkService(eda,storage),eda,options,a,b,c,text,layers,setSelected:v=>selected=v,setTab:v=>tab=v,setFailure:v=>failAt=v};
}
test('mil/mm conversion and nine-way alignment basis',()=>{assert.ok(Math.abs(toMil(.762,'mm')-30)<1e-9);assert.equal(toMil(30,'mil'),30);assert.equal(attrKind('Designator'),'designator');assert.equal(attrKind('Name'),'name');const box={minX:0,maxX:100,minY:0,maxY:100};assert.equal(positionText(box,'R1',20,4,'center',10).x,50);assert.ok(positionText(box,'R1',20,4,'top',10).y>100);assert.ok(positionText(box,'R1',20,4,'left',10).x<0);});
test('selected component expands to attributes, bottom and unrelated text excluded',async()=>{const f=fixture();const p=await f.s.plan(f.options);assert.deepEqual(p.changes.map(c=>c.id),['a','b']);await f.s.apply(p);assert.equal(f.a.fontSize,42);assert.equal(f.text.fontSize,40);assert.equal(await f.s.restore(),2);assert.equal(f.a.fontSize,40);});
test('all/side scope, direct text selection, and locked parent protection',async()=>{const f=fixture();assert.equal((await f.s.plan({...f.options,scope:'all',side:'both'})).count,4);f.setSelected(['s']);assert.deepEqual((await f.s.plan(f.options)).changes.map(c=>c.id),['s']);f.setSelected(['c']);f.c.primitiveLock=true;assert.equal((await f.s.plan(f.options)).count,0);});
test('name visibility does not change component names or unrelated fields',async()=>{const f=fixture();const p=await f.s.plan({...f.options,resize:false,name:'hide'});assert.deepEqual(p.changes.map(c=>c.id),['b']);await f.s.apply(p);assert.equal(f.b.valueVisible,false);assert.equal(f.b.value,'10K');assert.equal(f.a.valueVisible,true);await f.s.restore();assert.equal(f.b.valueVisible,true);});
test('body avoidance moves visible text without moving a hidden name',async()=>{const f=fixture();const p=await f.s.plan({...f.options,position:'auto',avoidBody:true,name:'hide'});assert.ok(p.changes.find(c=>c.id==='a').after.y>150);assert.equal(p.changes.find(c=>c.id==='b').after.x,undefined);await f.s.apply(p);assert.equal(f.a.alignMode,5);assert.equal(f.b.valueVisible,false);await f.s.restore();assert.equal(f.a.y,100);});
test('stale preview and switched board rejected before mutation',async()=>{const f=fixture();const p=await f.s.plan(f.options);f.a.fontSize=50;await assert.rejects(()=>f.s.apply(p),/重新预览/);assert.equal(f.b.fontSize,40);f.a.fontSize=40;f.setTab('other');await assert.rejects(()=>f.s.apply(p),/切换/);});
test('partial failure rolls back the new adjustment and retains the previous undo', async () => {
 const f = fixture();
 await f.s.apply(await f.s.plan(f.options));
 const previous = f.s.load();
 const next = await f.s.plan({...f.options, fontSize:44,lineWidth:6.7});
 f.setFailure(4);
 await assert.rejects(() => f.s.apply(next), /已恢复/);
 assert.equal(f.a.fontSize,42);
 assert.equal(f.b.fontSize,42);
 assert.deepEqual(f.s.load(), previous);
 assert.equal(await f.s.restore(), 2);
 assert.equal(f.a.fontSize, 40);
});
test('null inherited position skipped, size still editable; non-positive sizing rejected',async()=>{const f=fixture();f.a.x=null;const p=await f.s.plan({...f.options,position:'top'});assert.equal(p.unplaced,1);assert.equal(p.changes.find(c=>c.id==='a').after.x,undefined);await assert.rejects(()=>f.s.plan({...f.options,lineWidth:0}),/正数/);});
test('view hiding/transparency restore exact initial per-side state without touching text',async()=>{const f=fixture();await f.s.display('hide','both');assert.deepEqual(f.layers.map(l=>l.layerStatus),[2,2]);await f.s.display('fade','both',60);assert.deepEqual(f.layers.map(l=>l.transparency),[60,60]);await f.s.display('restore','both');assert.deepEqual(f.layers.map(l=>l.layerStatus),[1,2]);assert.deepEqual(f.layers.map(l=>l.transparency),[10,20]);assert.equal(f.a.valueVisible,true);});

test('validates silk height, ratio and pad clearance in both units', async () => {
 const {s,options}=fixture();
 await assert.rejects(() => s.plan({...options, gap:5.99}), /至少为 6 mil/);
 await assert.rejects(() => s.plan({...options, fontSize:40, lineWidth:5.9}), /至少为 6／40/);
 await s.plan({...options, fontSize:20, lineWidth:3});
 await s.plan({...options, fontSize:2000, lineWidth:300});
 assert.equal(fitSilkRatio(40,6,'lineWidth'),undefined);
 assert.equal(fitSilkRatio(40,3,'fontSize'),20);
 assert.equal(fitSilkRatio(20,1,'lineWidth'),3);
 await s.plan({...options, unit:'mm', fontSize:1.016, lineWidth:.15494, gap:.1524});
});

test('unsupported geometry allows basic adjustment and unsupported writes identify the failed step', async () => {
 const {s,eda,options,a}=fixture();
 const unsupported=async()=>{ throw new Error('Not implemented'); };
 eda.pcb_PrimitiveArc={getAll:unsupported};
 eda.pcb_PrimitivePad={getAll:unsupported};
 eda.pcb_Primitive.getPrimitivesBBox=unsupported;
 eda.pcb_SelectControl.getAllSelectedPrimitives_PrimitiveId=unsupported;
 const plan=await s.plan({...options,scope:'all',avoidPads:true,avoidBody:true});
 assert.ok(plan.warnings.includes('独立焊盘与槽孔'));
 assert.ok(plan.warnings.includes('元件外形边界'));
 await s.apply(plan);
 assert.equal(a.fontSize,42);
 const next=await s.plan({...options,scope:'all',fontSize:44,lineWidth:6.7});
 eda.pcb_PrimitiveAttribute.modify=unsupported;
 await assert.rejects(() => s.apply(next), /暂不支持写入丝印调整/);
 assert.equal(a.fontSize,42);
 assert.ok(s.load().changes.length);
});

test('each avoidance rule can move text away from a known obstacle', async () => {
 for (const rule of ['avoidPads','avoidSilk','avoidBody']) {
  const {s,eda,options,a,b}=fixture();
  const box={minX:85,maxX:125,minY:85,maxY:115};
  const getBox=eda.pcb_Primitive.getPrimitivesBBox;
  eda.pcb_Primitive.getPrimitivesBBox=async ids=>ids[0]==='slot'?box:getBox(ids);
  eda.pcb_PrimitivePad={getAll:async()=>[{
   getState_PrimitiveId:()=> 'slot',getState_Layer:()=>12,getState_Hole:()=>['SLOT',10,40],
   getState_X:()=>100,getState_Y:()=>100,
  }]};
  b.x=a.x;
  b.y=a.y;
  const plan=await s.plan({...options,roles:['designator'],[rule]:true});
  assert.ok(plan.changes[0]?.after.y!==undefined,rule);
 }
});

test('outline source works on clients without curve discretization and unknown outlines do not block the entire board', async () => {
 const {s,eda,options}=fixture();
 const outline={minX:-500,maxX:500,minY:-500,maxY:500};
 const getBox=eda.pcb_Primitive.getPrimitivesBBox;
 eda.pcb_Primitive.getPrimitivesBBox=async ids=>ids[0]==='outline'?outline:getBox(ids);
 eda.pcb_PrimitivePolyline={getAll:async (_net,layer)=>layer===11?[{
  getState_PrimitiveId:()=> 'outline',
  getState_Polygon:()=>({
   getSource:()=>['R',-500,500,1000,1000,0,1,45],
   discretize:async()=>{ throw new Error('Not implemented'); },
  }),
 }]:[]};
 const settings={...options,roles:['designator'],position:'auto',avoidPads:true};
 const plan=await s.plan({...settings,numberMarker:true});
 assert.equal(plan.conflicts,0);
 assert.ok(plan.changes[0].after.y>150);
 assert.ok(!plan.warnings.some(w=>w.includes('闭合板框')));
 const [item]=await eda.pcb_PrimitivePolyline.getAll(undefined,11);
 const polygon=item.getState_Polygon();
 polygon.getSource=()=>undefined;
 item.getState_Polygon=()=>polygon;
 eda.pcb_PrimitivePolyline.getAll=async (_net,layer)=>layer===11?[item]:[];
 const fallback=await s.plan(settings);
 assert.equal(fallback.conflicts,0);
 assert.ok(fallback.changes[0].after.y>150);
 assert.ok(fallback.warnings.includes('板框与开槽曲线'));
});

test('crowded positions support paired numbers and arrow strokes, all removed by undo', async () => {
 for (const mode of ['numberMarker','arrowMarker','diagonal']) {
  const {s,eda,options,a}=fixture();
  const layer=mode==='diagonal'?4:3;
  a.layer=layer;
  a.value='REFERENCE1';
  const corners=[[-1000,-1000],[1000,-1000],[1000,1000],[-1000,1000]];
  const edge=(start,end)=>({
   getState_StartX:()=>start[0],getState_StartY:()=>start[1],
   getState_EndX:()=>end[0],getState_EndY:()=>end[1],
  });
  const blockerBoxes=[
   {minX:175,maxX:190,minY:90,maxY:110},
   {minX:175,maxX:190,minY:-110,maxY:30},
  ];
  const created=new Map();
  let next=0;
  const create=async()=> {
   const id='marker-'+ ++next;
   const item={getState_PrimitiveId:()=>id};
   created.set(id,item);
   return item;
  };
  const remove=async id=>created.delete(id);
  Object.assign(eda.pcb_PrimitiveString,{
   create:async (...args)=>{
    assert.equal(args.at(-1),false);
    return create();
   },
   delete:remove,get:async id=>created.get(id),
  });
  eda.pcb_PrimitiveLine={
   create,delete:remove,get:async id=>created.get(id),
   getAll:async (_net,layer)=>layer===11?corners.map((p,i)=>edge(p,corners[(i+1)%4])):[],
  };
  eda.pcb_PrimitiveLine.create=async()=>{throw new Error('Silkscreen must not use the copper line API');};
  eda.pcb_MathPolygon={createPolygon:source=>source};
  eda.pcb_PrimitiveFill={
   getAll:async requested=>requested===layer?blockerBoxes.map((_,i)=>({getState_PrimitiveId:()=>String(i)})):[],
   get:async id=>created.get(id),delete:remove,
   create:async (writtenLayer,polygon,net,_mode,_width,locked)=>{
    assert.equal(writtenLayer,layer);
    assert.equal(net,'');
    assert.equal(locked,false);
    assert.equal(polygon[2],'L');
    return create();
   },
  };
  const bbox=eda.pcb_Primitive.getPrimitivesBBox;
  eda.pcb_Primitive.getPrimitivesBBox=async ids=>blockerBoxes[ids[0]]??bbox(ids);
  // Four local label boxes extend well beyond the centerline or short number tags.
  blockerBoxes.splice(0,2,
   {minX:170,maxX:190,minY:160,maxY:215},
   {minX:170,maxX:190,minY:-15,maxY:43},
   {minX:190,maxX:205,minY:123,maxY:169},
   {minX:190,maxX:205,minY:31,maxY:77},
   {minX:-5,maxX:10,minY:123,maxY:169},
   {minX:-5,maxX:10,minY:31,maxY:77});
  if (mode==='diagonal') blockerBoxes.push(
   {minX:70,maxX:130,minY:160,maxY:1000},
   {minX:70,maxX:130,minY:-1000,maxY:40},
   {minX:-1000,maxX:40,minY:70,maxY:130},
   {minX:160,maxX:1000,minY:70,maxY:130},
  );
  const plan=await s.plan({...options,side:'both',roles:['designator'],position:'auto',avoidSilk:true,
   numberMarker:mode==='numberMarker',arrowMarker:mode!=='numberMarker'});
  assert.equal(plan.markers.length,mode==='numberMarker'?2:3,mode);
  if (mode!=='arrowMarker') {
   assert.notEqual(plan.changes[0].after.x,100);
   assert.notEqual(plan.changes[0].after.y,100);
  }
  await s.apply(plan);
  assert.equal(created.size,plan.markers.length);
  assert.equal(await s.restore(),1+plan.markers.length);
  assert.equal(a.x,100);
  assert.equal(a.y,100);
  assert.equal(created.size,0);
 }
});

test('snapshot restores silk across multiple adjustments and removes later plugin markers', async () => {
 const {s,eda,options,a,b,c}=fixture();
 const markers=new Map();
 eda.pcb_MathPolygon={createPolygon:source=>source};
 eda.pcb_PrimitiveFill={
  create:async layer=>{
   const item={getState_PrimitiveId:()=>'arrow',getState_Layer:()=>layer,getState_PrimitiveLock:()=>false};
   markers.set('arrow',item);
   return item;
  },
  get:async id=>markers.get(id),delete:async id=>markers.delete(id),
 };
 assert.equal(await s.saveSnapshot(),4);
 const first=await s.plan({...options,position:'top',secondary:'right',allDirections:false,rotate:true});
 first.markers=[{kind:'fill',layer:3,source:[]}];
 await s.apply(first);
 assert.ok(a.y>150);
 await s.apply(await s.plan({...options,fontSize:44,lineWidth:6.7,name:'hide'}));
 assert.equal(a.fontSize,44);
 assert.equal(b.valueVisible,false);
 c.primitiveLock=true;
 assert.deepEqual(await s.restoreSnapshot(),{restored:2,removed:1,failed:[]});
 assert.equal(a.fontSize,40);
 assert.equal(a.y,100);
 assert.equal(b.valueVisible,true);
 assert.equal(c.primitiveLock,true);
 assert.equal(markers.size,0);
});

test('selected text avoids an unselected opposite-side component', async () => {
 const {s,eda,options,a}=fixture();
 eda.pcb_Primitive.getPrimitivesBBox=async ([id])=>id==='d'||id==='pin2'
  ?{minX:140,maxX:250,minY:140,maxY:250}
  :{minX:50,maxX:150,minY:50,maxY:150};
 a.x=200;
 a.y=200;
 const plan=await s.plan({...options,roles:['designator'],avoidBody:true});
 assert.equal(plan.count,1);
 assert.ok(Number.isFinite(plan.changes[0].after.x)||Number.isFinite(plan.changes[0].after.y));
 assert.notEqual(plan.changes[0].after.y??a.y,200);
});

test('clear numbers removes only recorded strings and preserves ordinary text and adjustment history', async () => {
 const {s,eda,options}=fixture();
 const plan=await s.plan(options);
 let n=0;
 const items=new Map();
 const add=(id,text,locked=false)=>{
  const item={locked,getState_Text:()=>text,getState_Layer:()=>4,
   getState_PrimitiveId:()=>id,getState_PrimitiveLock(){return this.locked;}};
  items.set(id,item);
  return item;
 };
 Object.assign(eda.pcb_PrimitiveString,{
  create:async (_layer,_x,_y,text)=>add('generated-'+ ++n,text),
  get:async id=>items.get(id),
  getAll:async ()=>[...items.values()],
  delete:async id=>!items.get(id).locked&&items.delete(id),
  modify:async (id,{primitiveLock})=>{items.get(id).locked=primitiveLock;},
 });
 add('manual','#1');
 plan.markers=[{kind:'string',layer:4,text:'#1'}];
 await s.apply(plan);
 await s.apply({...await s.plan({...options,fontSize:44,lineWidth:6.7}),markers:[]});
 add('legacy','#2',true);
 const journal=s.load();
 journal.changes.push({kind:'string',id:'legacy',created:true});
 s.save(journal);
 assert.deepEqual(await s.clearNumbers(),{removed:2,failed:[]});
 assert.deepEqual([...items.keys()],['manual']);
 assert.equal(await s.restore(),2);
 assert.deepEqual(await s.clearNumbers(),{removed:0,failed:[]});
});

test('batch locks both silk layers and only changes components when requested', async () => {
 const {s,eda,options,a,c}=fixture();
 await s.apply(await s.plan(options));
 const journal=s.load();
 const makePrimitive=(id,layer,locked=false)=>({
  locked, getState_Layer:()=>layer, getState_PrimitiveId:()=>id,
  getState_PrimitiveLock(){return this.locked;},
 });
 const arrow=makePrimitive('old-arrow',4,true);
 const number=makePrimitive('old-number',3,true);
 const copper=makePrimitive('copper',1);
 const attach=(type,items,setLock=async (item,locked)=>{item.locked=locked;})=>{
  const get=async id=>items.find(item=>item.getState_PrimitiveId()===id);
  eda['pcb_Primitive'+type]={
   getAll:async()=>items,get,
   modify:async (id,{primitiveLock})=>setLock(await get(id),primitiveLock),
  };
 };
 attach('Fill',[arrow,copper]);
 attach('String',[number]);
 attach('Component',[c],async (item,locked)=>{item.primitiveLock=locked;});
 for (const type of ['Arc','Polyline','Line','Image','Object','Dimension']) attach(type,[]);
 assert.equal((await s.setLocks(true,false)).silk,3);
 assert.equal(a.primitiveLock,true);
 assert.equal(c.primitiveLock,false);
 assert.equal(copper.locked,false);
 assert.equal((await s.setLocks(true,true)).components,1);
 assert.equal((await s.setLocks(false,false)).silk,5);
 assert.equal(arrow.locked,false);
 assert.equal(number.locked,false);
 assert.equal(c.primitiveLock,true);
 assert.equal((await s.setLocks(false,true)).components,1);
 assert.equal(c.primitiveLock,false);
 assert.deepEqual(s.load(),journal);
 assert.equal(await s.restore(),2);
});

test('batch reports unconfirmed writes and stops when the PCB changes', async () => {
 const {s,eda,a,b,setTab}=fixture();
 const modify=eda.pcb_PrimitiveAttribute.modify;
 eda.pcb_PrimitiveAttribute.modify=async ()=>{};
 const failed=await s.setLocks(true,false);
 assert.equal(failed.failed,3);
 assert.match(failed.issues.join('\n'),/回读不一致/);
 eda.pcb_PrimitiveAttribute.modify=async (...args)=>{
  await modify(...args);
  setTab('other');
 };
 const interrupted=await s.setLocks(true,false);
 assert.equal(interrupted.failed,1);
 assert.match(interrupted.interrupted,/切换/);
 assert.equal(a.primitiveLock,true);
 assert.equal(b.primitiveLock,false);
});

test('same-component designator and name move together without a marker when a local slot fits', async () => {
 const {s,options,a,b}=fixture();
 b.x=400;
 const plan=await s.plan({...options,position:'auto',avoidBody:true,avoidSilk:true,numberMarker:true});
 assert.equal(plan.markers.length,0);
 await s.apply(plan);
 assert.equal(a.x,b.x);
 assert.ok(a.y>b.y && a.y-b.y<75);
 assert.ok(b.y-30>150);
});

test('ordinary silk searches the board when all local slots are blocked', async () => {
 const {s,eda,options,text,a}=fixture();
 a.primitiveLock=true;
 eda.pcb_PrimitivePad={getAll:async()=>[{
  getState_PrimitiveId:()=> 'blocked-zone', getState_Layer:()=>1,
 }]};
 const bbox=eda.pcb_Primitive.getPrimitivesBBox;
 eda.pcb_Primitive.getPrimitivesBBox=async ids=>ids[0]==='blocked-zone'
  ?{minX:650,minY:650,maxX:1150,maxY:1150}:bbox(ids);
 eda.pcb_PrimitivePolyline={getAll:async (_net,layer)=>layer===11?[{
  getState_Polygon:()=>({getSource:()=>['R',0,1600,1600,1600,0,0]}),
 }]:[]};
 const plan=await s.plan({...options,scope:'all',avoidPads:true});
 const moved=plan.changes.find(change=>change.id==='s');
 assert.deepEqual(plan.lockedLabels,['R1']);
 assert.equal(plan.conflicts,0);
 assert.ok(moved.after.x<650||moved.after.y<650||moved.after.x>1150||moved.after.y>1150);
 assert.equal(plan.markers.length,0);
 await s.apply(plan);
 await s.restore();
 assert.equal(text.x,900);
 assert.equal(text.y,900);
});
