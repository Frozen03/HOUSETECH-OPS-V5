const test=require('node:test'),assert=require('node:assert/strict');
const publication=require('../server/material-publication'),review=require('../server/material-review');
function fixture(){
 const materials=['A','B'].map((id,i)=>({id,name:'Kabel '+id,uom:'m',qty:i+3,price:i+2}));
 const items=materials.map(m=>({id:'c'+m.id,kind:'MATERIAL',name:m.name,uom:m.uom,materialId:m.id,activePrice:m.price}));
 const before={materials,catalog:{items},prices:{byId:{A:2,B:3}},rules:[],pending:[{materialId:'A'}],movements:[{materialId:'A',qtyDelta:3}]};
 const history={jobs:[{materials:[{materialId:'A',qty:17}]}],docs:[{items:[{catalogId:'cA',qty:19}]}]};
 const space={recipes:[{catalogId:'cA'}],meetings:[],pzi:[]};
 const [proposal]=review.proposals([{materialIds:['A','B'],name:'Kabel'}],materials,items);
 const row={...proposal,targetKey:'c:cB',countedQty:0,price:3};
 return {before,history,space,row};
}
test('FIN-X05 chosen stock and catalog ids survive, zero is audited, old journals and documents stay equal',()=>{
 const {before,history,space,row}=fixture(),original=structuredClone(history);
 const {next,data,backup}=publication.prepare([row],before,space,history,'owner',()=>{});
 assert.equal(data.materials[0].id,'B');assert.equal(data.materials[0].qty,0);assert.deepEqual(data.materials[0].aliasIds,['A']);
 assert.equal(data.catalog.items[0].id,'cB');assert.equal(next.recipes[0].catalogId,'cB');
 assert.equal(data.pending[0].materialId,'B');assert.equal(data.movements[0].originalMaterialId,'A');
 const tx=data.movements.at(-1);assert.equal(tx.type,'inventory');assert.equal(tx.qtyBefore,7);assert.equal(tx.qtyAfter,0);
 assert.equal(tx.qtyDelta,-7);assert.deepEqual(history,original);assert.equal(before.materials.length,2);
 const reloaded=JSON.parse(JSON.stringify(backup,(key,value)=>value&&typeof value==='object'&&!Array.isArray(value)?Object.fromEntries(Object.entries(value).reverse()):value));
 const undo=publication.restore(backup.id,reloaded,data,next,history,'owner');
 assert.deepEqual(undo.data,before);assert.deepEqual(undo.next.recipes,space.recipes);
 assert.equal(undo.next.materialAudit.length,2);assert.equal(undo.next.materialUndo,null);
 assert.throws(()=>publication.restore(backup.id,backup,undo.data,undo.next,history,'owner'));
});
test('FIN-X05 no invented target, tampered copy, stale stock or newly recorded journal can be undone',()=>{
 const {before,history,space,row}=fixture();
 const apply=r=>publication.prepare([r],before,space,history,'owner',()=>{});
 assert.throws(()=>apply({...row,targetKey:'c:unrelated'}));
 const {next,data,backup}=apply(row);
 assert.throws(()=>publication.restore(backup.id,{...backup,at:0},data,next,history,'owner'));
 assert.throws(()=>publication.restore(backup.id,backup,data,next,{...history,jobs:[]},'owner'));
 data.materials[0].qty=9;
 assert.throws(()=>publication.restore(backup.id,backup,data,next,history,'owner'));
});
