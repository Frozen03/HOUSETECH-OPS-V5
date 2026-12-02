const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm');
const html=fs.readFileSync('web/index.html','utf8');
const source=html.slice(html.indexOf('function matPct('),html.indexOf('async function renderMaterialPanel('));
function fixture(){
 const elements={matTbody:{innerHTML:''},matResults:{textContent:''},matSelectionHint:{textContent:''},matOutId:{value:'m'},matEditId:{value:'m'},matTxId:{value:'m'}};
 const context={window:{htPageMeta:{stock:{total:30}}},document:{getElementById:id=>elements[id],activeElement:null},matStock:[{id:'m',name:'Kabel <test>',category:'Kabli',qty:5,uom:'m',lastFullQty:100}],matSelectedId:'m',canAddRemoveMaterial:()=>true,canEditMaterial:()=>true,canWriteMaterialNfc:()=>true,escapeHtml:s=>String(s).replaceAll('<','&lt;').replaceAll('>','&gt;')};
 vm.createContext(context);vm.runInContext(source,context);return {context,elements};
}
test('material cards retain quantities, selection, stock warnings and escaped names',()=>{
 const {context,elements}=fixture();context.renderMaterialTable();
 assert.match(elements.matTbody.innerHTML,/Kabel &lt;test&gt;/);assert.match(elements.matTbody.innerHTML,/Nizka zaloga/);assert.match(elements.matTbody.innerHTML,/material-selected/);
 assert.equal(elements.matResults.textContent,'Prikazanih 1 od 30 materialov · najprej nizka zaloga, nato najpogosteje uporabljeni');assert.equal(context.matStock[0].qty,5);
 context.canEditMaterial=()=>false;context.canWriteMaterialNfc=()=>false;context.renderMaterialTable();assert.doesNotMatch(elements.matTbody.innerHTML,/> Uredi<|> Zgodovina<|Zapiši NFC/);assert.match(elements.matTbody.innerHTML,/Zaloga/);
});
test('refresh preserves valid material selections and clears missing selections',()=>{
 const {context,elements}=fixture();context.renderMatSelectOptions();assert.equal(elements.matEditId.value,'m');
 context.matStock=[];context.renderMatSelectOptions();context.renderMaterialTable();assert.equal(elements.matEditId.value,'');assert.equal(context.matSelectedId,null);assert.match(elements.matTbody.innerHTML,/colspan="5"/);
});
