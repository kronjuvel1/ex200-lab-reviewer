global.RH=require('../engine.js');const LAB=require('../tasks.js');
const seeds=+(process.argv[2]||12);let bad=0,n=0;const fails={};
for(const m of LAB.META){ if(m.manual)continue;
 for(let seed=0;seed<seeds;seed++){ const t=LAB.make(m.id,seed); const s=LAB.practiceMachine(t); const pre=RH.grade(s,t);
  const log=[];const ans=(t.answers||[]).slice();for(const c of t.sol){let r=RH.run(s,c);while(r.pending&&ans.length)r=RH.answer(s,r.pending,ans.shift());const e=r.out.filter(x=>x.t==='e').map(x=>x.s).join('');if(e)log.push('$ '+c.split('\n')[0]+' → '+e.trim().split('\n')[0]);if(r.pending)log.push('PENDING '+r.pending.ask.q);}if(ans.length)log.push('UNUSED ANSWERS '+ans.join(','));
  const post=RH.grade(s,t); n++;
  if(pre.pass||!post.pass){bad++; (fails[m.id]=fails[m.id]||[]).push({seed,p:t.p,pre:pre.pass,items:post.items.filter(i=>!i.live||i.boot===false).map(i=>i.label),boot:post.bootErrs,log});}
 }}
for(const k in fails){console.log('FAIL',k,JSON.stringify(fails[k][0],null,1).slice(0,900));}
console.log(n,'task variants tested,',bad,'failing');
// exams
const exams=[...LAB.EXAMS];for(let i=1;i<=Math.max(3,seeds);i++)exams.push(LAB.randomExam(i));
let exBad=0;
for(const ex of exams){const m=LAB.examMachine(ex);const ts=LAB.examTasks(ex);
 // solve in listed order, with storage-sharing fix for lvm-new after swap-part in random exams handled by 'over'
 for(const t of ts){const ans=(t.answers||[]).slice();for(const c of t.sol){let r=RH.run(m,c);while(r.pending&&ans.length)r=RH.answer(m,r.pending,ans.shift());}}
 const f=[];for(const t of ts){const g=RH.grade(m,t);if(!g.pass)f.push(t.id+': '+g.items.filter(i=>!i.live||i.boot===false).map(i=>i.label).join('; ')+' '+g.bootErrs.join(';'));}
 if(f.length){exBad++;console.log('EXAM',ex.id,ex.ids.join(','),'\n  ',f.join('\n   '));}}
console.log(exams.length,'exams tested,',exBad,'with failures');
process.exit(bad||exBad?1:0);
