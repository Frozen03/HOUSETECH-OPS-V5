function send(req,res,list,extra={}){if(req.query.page===undefined)return res.json(list);const page=Math.max(1,parseInt(req.query.page)||1),limit=Math.min(50,Math.max(1,parseInt(req.query.limit)||25)),total=list.length;return res.json({items:list.slice((page-1)*limit,page*limit),page,limit,total,pages:Math.max(1,Math.ceil(total/limit)),...extra});}
module.exports={send};
