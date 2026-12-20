'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const items=require('../web/document-items');
const controls=()=>Object.fromEntries(['name','description','price','search'].map(name=>[name,{value:''}]));
test('catalog material selection automatically fills name, description, unit price and search',()=>{
 const fields=controls();
 const selected={kind:'material',id:'m1',catalogId:'c1',label:'[M] Kamera',desc:'Kamera',description:'8 MP',price:100};
 assert.equal(items.fillAlternativeCatalog(selected,fields).name,'Kamera');
 assert.equal(fields.name.value,'Kamera');
 assert.equal(fields.description.value,'8 MP');
 assert.equal(fields.price.value,'100');
 assert.equal(fields.search.value,'Kamera');
 assert.equal(items.resolveAlternativeName(fields.name.value,selected),'Kamera');
});
test('service and legacy catalog rows use reliable name fallback and preserve zero price',()=>{
 const fields=controls();
 const selected={kind:'service',id:'s1',name:'Montaža',desc:'',description:'Pritrditev',price:0};
 items.fillAlternativeCatalog(selected,fields);
 assert.equal(fields.name.value,'Montaža');
 assert.equal(fields.price.value,'0');
 assert.equal(items.resolveAlternativeName('',selected),'Montaža');
 assert.equal(items.resolveAlternativeName('Montaža po meri',selected),'Montaža po meri');
 assert.equal(items.alternativeCatalogFields({label:'[S] Programiranje',price:null}).name,'Programiranje');
 assert.equal(items.alternativeCatalogFields({label:'[S] Programiranje',price:null}).price,'');
 assert.equal(items.searchCatalog([selected],'montaža')[0].item.id,'s1');
});
test('manual name remains editable and a genuinely nameless item cannot be selected',()=>{
 assert.equal(items.resolveAlternativeName('Ročna alternativa',null),'Ročna alternativa');
 assert.equal(items.resolveAlternativeName('',null),'');
 assert.equal(items.fillAlternativeCatalog({label:'[M] undefined',price:5},controls()),null);
});
test('actual modal connects selection and save to the shared catalog helper',()=>{
 const source=fs.readFileSync(path.join(__dirname,'../web/finance.js'),'utf8');
 const block=source.slice(source.indexOf('editAlternative:(index'),source.indexOf('window.HTInbound.init'));
 assert.match(block,/resolveAlternativeName\(\$\("#altName"\)\.value,selected\)/);
 assert.match(block,/fillAlternativeCatalog\(item,/);
 assert.match(block,/refId:selected\.id,catalogId:selected\.catalogId/);
 assert.match(block,/renderItems\(\);scheduleDraft\(\)/);
});
