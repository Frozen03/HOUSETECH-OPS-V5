"use strict";
const {review}=require("./engine");
const topics={received:"invoice",invoice:"invoice",advance:"advance",credit:"credit",vat:"vat",payroll:"payroll",settlement:"settlement"};
function legalContext(kind,{jurisdiction,date}={}) {
 if(!topics[kind]) return {requiresReview:true,canIssue:false,sources:[],reason:"Unsupported topic"};
 return review({jurisdiction,date,topic:topics[kind]});
}
module.exports={legalContext};
