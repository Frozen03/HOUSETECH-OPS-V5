"use strict";
const {createRegistry}=require("./registry");
const records=require("./si-2026.json");
const registry=createRegistry(records);
function calculateVat(netCents, rateBasisPoints) {
  if (!Number.isSafeInteger(netCents) || !Number.isSafeInteger(rateBasisPoints) || rateBasisPoints<0 || rateBasisPoints>10000) throw new Error("Invalid VAT input");
  const n=BigInt(netCents)*BigInt(rateBasisPoints);
  const vat=Number((n<0n?-1n:1n)*(( (n<0n?-n:n)+5000n)/10000n));
  if(!Number.isSafeInteger(netCents+vat)) throw new Error("Amount overflow");
  return {netCents,vatCents:vat,grossCents:netCents+vat};
}
function review({jurisdiction,date,topic}) {
  const sources=registry.find({jurisdiction,date,topic,approvedOnly:false});
  return {jurisdiction,date,topic,sources,requiresReview:true,canIssue:false};
}
module.exports={calculateVat,review};
