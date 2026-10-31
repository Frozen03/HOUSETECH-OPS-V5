const fs=require('fs'),path=require('path');
const root=path.resolve(__dirname,'..');
function copy(source,target){const destination=path.join(root,'web','vendor',target);fs.mkdirSync(path.dirname(destination),{recursive:true});fs.copyFileSync(path.join(root,'node_modules',source),destination);}
copy('@fortawesome/fontawesome-free/css/all.min.css','fontawesome/css/all.min.css');
fs.cpSync(path.join(root,'node_modules/@fortawesome/fontawesome-free/webfonts'),path.join(root,'web/vendor/fontawesome/webfonts'),{recursive:true});
copy('@fortawesome/fontawesome-free/LICENSE.txt','fontawesome/LICENSE.txt');
copy('tailwindcss/LICENSE','Tailwind-LICENSE.txt');
copy('@e965/xlsx/dist/xlsx.full.min.js','xlsx.full.min.js');copy('@e965/xlsx/LICENSE','XLSX-LICENSE.txt');
copy('jspdf/dist/jspdf.umd.min.js','jspdf.umd.min.js');copy('jspdf/LICENSE','jsPDF-LICENSE.txt');
copy('jspdf-autotable/dist/jspdf.plugin.autotable.min.js','jspdf.plugin.autotable.min.js');copy('jspdf-autotable/LICENSE.txt','AutoTable-LICENSE.txt');
