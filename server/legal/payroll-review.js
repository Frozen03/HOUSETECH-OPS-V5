"use strict";
const {legalContext}=require("./advisory");
function reviewPayroll({jurisdiction,date,kind="payroll"}) {
 if(!["payroll","settlement"].includes(kind)) throw new Error("Unsupported payroll review");
 return {...legalContext(kind,{jurisdiction,date}),requiresReview:true,canIssue:false,reason:"Verified payroll rules and accountant comparison required"};
}
module.exports={reviewPayroll};
