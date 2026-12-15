"use strict";
const crypto=require("node:crypto");
function snapshot(context) {
 const payload=JSON.stringify(context);
 return {payload,sha256:crypto.createHash("sha256").update(payload).digest("hex")};
}
function verify(record) {
 return typeof record?.payload==="string"&&snapshot(JSON.parse(record.payload)).sha256===record.sha256;
}
module.exports={snapshot,verify};
