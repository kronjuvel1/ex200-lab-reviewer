require('./build-engine.js');
const fs=require('fs');const rd=f=>fs.readFileSync(f,'utf8');
const parts={CMJS:rd('vendor/codemirror/cm-all.min.js'),CMCSS:rd('vendor/codemirror/cm-all.css'),CSS:rd('ui.css'),ENGINE:rd('engine.js'),TASKS:rd('tasks.js')};
for(const k of ['CMJS','ENGINE','TASKS']) if(/<\/script/i.test(parts[k])) throw new Error(k+' contains </script');
let h=rd('index.src.html');for(const k in parts) h=h.replace('/*'+k+'*/',()=>parts[k]);
fs.mkdirSync('dist',{recursive:true});fs.writeFileSync('dist/index.html',h);console.log('built',Math.round(h.length/1024)+'KB');
