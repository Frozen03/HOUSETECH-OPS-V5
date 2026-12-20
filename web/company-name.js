(function(root,factory){const value=factory();if(typeof module==='object')module.exports=value;else root.HTCompanyName=value;})(typeof globalThis==='undefined'?this:globalThis,function(){
 'use strict';
 function names(row){
  const full=String(row?.registeredName||row?.fullName||row?.name||'').trim();
  if(row?.shortName)return {short:String(row.shortName).trim(),full};
  // Derive only a display suggestion. Keep the full registry name verbatim.
  const legal=full.match(/(?:,?\s+)(d\s*\.\s*o\s*\.\s*o\s*\.?|d\s*\.\s*d\s*\.?|s\s*\.\s*p\s*\.?|k\s*\.\s*d\s*\.?)$/i);
  if(!legal)return {short:full,full};
  const base=full.slice(0,legal.index).trim().replace(/,$/,'');
  const chunks=base.split(/,\s*|\s+[–—-]\s+/).map(s=>s.trim()).filter(Boolean);
  if(chunks.length<2)return {short:full,full};
  const suffix=legal[1].replace(/\s/g,'').replace(/\.?$/ ,'.');
  const chosen=/^s\./i.test(suffix)?chunks.at(-1):chunks[0];
  return {short:chosen.length>=2?chosen+' '+suffix:full,full};
 }
 return {names};
});
