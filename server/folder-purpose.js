const purposes=['received','issued','catalog','customers','archive'];
function classify(){
 return {purpose:'unknown',question:'Kam spada ta mapa? Izberi namen; odločitev si bom zapomnil.',source:'question'};
}
module.exports={purposes,classify};
