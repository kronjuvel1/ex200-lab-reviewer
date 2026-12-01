const fs=require('fs');const files=fs.readdirSync('src').filter(f=>/^\d\d-.*\.js$/.test(f)).sort();
const body=files.map(f=>'// ---- '+f+' ----\n'+fs.readFileSync('src/'+f,'utf8')).join('\n');
fs.writeFileSync('engine.js','const RH = (function(){\n"use strict";\n'+body+'\nreturn API;\n})();\nif (typeof module !== "undefined") module.exports = RH;\n');
