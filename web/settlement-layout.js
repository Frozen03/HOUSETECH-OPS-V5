(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.HTSettlementLayout=factory();})(typeof globalThis!=='undefined'?globalThis:this,function(){
 function layout(r){return r.presentation||{showPeople:r.kind==='people',showObject:r.kind==='people'||(r.filters?.objectIds?.length!==1&&new Set([...r.work,...r.material].map(x=>x.projectId+'|'+x.object)).size>1),scopeLabel:r.work[0]?.project||r.material[0]?.project||''};}
 function objectLabel(r,row){return r.filters?.projectId?row.object:[row.project,row.object].filter(Boolean).join(' / ');}
 const keys=['summary','people','work','material','adjustments'];
 function pdfOptions(input){const value=input&&typeof input==='object'?input:{};const result=Object.fromEntries(keys.map(k=>[k,value[k]!==false]));if(!Object.values(result).some(Boolean))throw Error('Izberi vsaj en del PDF obračuna.');return result;}
 return {layout,objectLabel,pdfOptions};
});

