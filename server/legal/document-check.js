"use strict";
const {legalContext}=require("./advisory");
const {calculateVat}=require("./engine");
function checkDocument({jurisdiction,date,kind,groups=[]}) {
 const context=legalContext(kind,{jurisdiction,date});
 const totals=groups.map(g=>{
  if(!["standard","reverse","exempt"].includes(g.mode)) throw new Error("Tax mode required");
  if(g.mode==="exempt"&&g.rateBasisPoints!==0) throw new Error("Exempt rate must be zero");
  const t=calculateVat(g.netCents,g.rateBasisPoints);
  return g.mode==="reverse"?{...t,informativeVatCents:t.vatCents,vatCents:0,grossCents:t.netCents}:t;
 });
 return {...context,totals};
}
module.exports={checkDocument};
