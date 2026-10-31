(function(root,factory){if(typeof module==='object'&&module.exports)module.exports=factory();else root.HTSettlementLayout=factory();})(typeof globalThis!=='undefined'?globalThis:this,function(){
 function layout(r){return r.presentation||{showPeople:r.kind==='people',showObject:r.kind==='people'||(r.filters?.objectIds?.length!==1&&new Set([...r.work,...r.material].map(x=>x.projectId+'|'+x.object)).size>1),scopeLabel:r.work[0]?.project||r.material[0]?.project||''};}
 function objectLabel(r,row){return r.filters?.projectId?row.object:[row.project,row.object].filter(Boolean).join(' / ');}
 return {layout,objectLabel};
});
