{
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const norm = s => s.trim().replace(/\s+/g, ' ');
const key = s => norm(s).toLowerCase().replace(/\./g, '');
const S = {items: [], loaded: false, failed: false, admin: false, token: null,
  q: '', teacher: '', sort: 'new', view: 'boxes', waitOnly: false, merging: null, qotd: null, lastLines: [], editing: null, confirming: null, banning: null, fresh: null,
  bans: [], banned: false, device: null};
try { S.device = localStorage.getItem('rb_device'); } catch {}
if (!S.device || !/^[A-Za-z0-9-]{8,64}$/.test(S.device)) {
  S.device = (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12));
  try { localStorage.setItem('rb_device', S.device); } catch {}
}
let toastTimer = null, lastRemoved = null, polling = null;

async function call(method, path, body) {
  const headers = {};
  if (body) headers['content-type'] = 'application/json';
  if (S.token) headers.authorization = 'Bearer ' + S.token;
  let r;
  try { r = await fetch(path, {method, headers, body: body ? JSON.stringify(body) : undefined, cache: 'no-store'}); }
  catch { throw {status: 0, error: 'Couldn’t reach the book — check your connection and try again.'}; }
  let data = {};
  try { data = await r.json(); } catch {}
  if (!r.ok) {
    if (r.status === 401 && S.admin && path !== '/api/admin/login') {
      S.admin = false; S.token = null; S.editing = S.confirming = null; renderRole();
      showToast('Admin session ended — sign in again.', false);
    }
    throw {status: r.status, error: data.error || 'Something went wrong. Try again.'};
  }
  return data;
}

async function load() {
  try {
    const d = await call('GET', '/api/entries?device=' + encodeURIComponent(S.device));
    S.items = Array.isArray(d.entries) ? d.entries.filter(e => e && typeof e.t === 'string' && typeof e.q === 'string') : [];
    S.loaded = true; S.failed = false;
  } catch (err) { if (err && err.status === 403) { setBanned(true); render(); return; } if (!S.loaded) S.failed = true; }
  if (S.banned) setBanned(false);
  if (S.admin) { try { const b = await call('GET', '/api/bans'); S.bans = Array.isArray(b.bans) ? b.bans : []; } catch {} }
  render();
}

function fmtDate(ms) { if (!ms) return ''; return new Date(ms).toLocaleDateString(undefined, {day: 'numeric', month: 'short', year: 'numeric'}); }

/* ---- one box per teacher (same code in the Claude and Cloudflare versions) ---- */
const HOOKS={react:null,merge:null,saveImage:null,shareLabel:'Save picture'};
/* bad-word filter: English + Hindi/Hinglish. Whole words, plus roots caught inside a word */
const BAD_WORDS=new Set(['ass','arse','asshole','bastard','dick','dicks','piss','slut','sluts','whore','wtf','stfu','fuk','fck','fuc','tits','boobs','porn','nude','bsdk','bkl','mkc','lund','randi','randwa','harami','haramzada','kutti','kamini','saali','chut','gaand','gand','jhaat','jhant']);
const BAD_ROOTS=['fuck','shit','bitch','cunt','motherf','madarchod','maderchod','madharchod','behenchod','bhenchod','benchod','bahenchod','bhosd','bhosad','chutiy','chutia','chutya','gaandu','gandu','lavda','lawda','lauda','laude','lodu','chodu','chod','चूत','चोद','भोसड','गांड','रंडी','लौड','लवड','हरामी','कुत्ती'];
const LEET={'0':'o','1':'i','3':'e','4':'a','5':'s','7':'t','@':'a','$':'s','!':'i'};
function badWord(...texts){
  for(const t of texts){
    for(const raw of String(t||'').toLowerCase().split(/\s+/)){
      const w=raw.replace(/[013457@$!]/g,c=>LEET[c]).replace(/[^a-zऀ-ॿ]/g,'');
      if(!w)continue;
      if(BAD_WORDS.has(w)||BAD_ROOTS.some(r=>w.includes(r)))return true;
    }
  }
  return false;
}
const BAD_MSG='Please keep it clean — that contains a word that isn’t allowed in the book.';
const rsum=it=>(it.r?.l||0)+(it.r?.h||0);
function rxHtml(it){
  if(it.st==='p')return'';
  return `<div class="rx"><button type="button" class="rbtn" data-x="react" data-k="l" aria-pressed="${!!it.my?.l}" aria-label="Funny">😂 <span>${it.r?.l||0}</span></button><button type="button" class="rbtn" data-x="react" data-k="h" aria-pressed="${!!it.my?.h}" aria-label="Love">❤️ <span>${it.r?.h||0}</span></button><button type="button" class="rbtn sh" data-x="share">Share</button></div>`;
}
function lineHtml(it){
  const id=it.rid,pend=it.st==='p';
  if(S.editing===id)return `<div class="ln" data-id="${esc(id)}">
      <label for="eT">Name of teacher</label><input id="eT" maxlength="80" value="${esc(it.t)}">
      <label for="eQ">Famous line</label><textarea id="eQ" maxlength="400">${esc(it.q)}</textarea>
      <div class="acts" style="margin-top:12px"><button class="danger" data-a="save">Save changes</button><button class="ghost" data-a="cancel">Cancel</button></div>
      <p class="msg err" id="eMsg"></p></div>`;
  const acts=S.admin?`<div class="acts">${pend?'<button class="danger" data-a="approve">Approve</button><button class="ghost" data-a="reject">Reject</button>':'<button class="ghost" data-a="edit">Edit</button><button class="ghost" data-a="del">Remove</button>'}${it.canBan?'<button class="ghost" data-a="ban">Ban</button>':''}</div>`:'';
  return `<div class="ln${S.fresh===id?' new':''}" data-id="${esc(id)}">
      <p class="q">${esc(it.q)}</p>
      ${S.admin&&pend?`<p class="lm">${esc(fmtDate(it.at))} · ${esc(it.by||'unknown')}</p>`:''}
      ${rxHtml(it)}
      ${acts}
      ${S.confirming===id?`<div class="confirm"><p>${pend?'Reject this line?':'Remove this line from the book?'}</p><button class="danger" data-a="yes">${pend?'Reject':'Remove'}</button><button class="ghost" data-a="no">Keep</button></div>`:''}
      ${S.banning===id?`<div class="confirm"><p>Ban ${esc(it.by||'this person')}? This device won’t be able to open the book.</p><button class="danger" data-a="banall">Ban &amp; remove their lines</button><button class="ghost" data-a="banonly">Ban only</button><button class="ghost" data-a="no">Cancel</button></div>`:''}
    </div>`;
}
function groupBoxes(lines){
  const g=new Map();
  for(const it of lines){const k=key(it.t);let b=g.get(k);if(!b){b={k,name:norm(it.t),ok:[],pend:[]};g.set(k,b)}(it.st==='p'?b.pend:b.ok).push(it)}
  for(const b of g.values()){
    const t=x=>x.ok||x.at||0;b.ok.sort((x,y)=>t(x)-t(y));b.pend.sort((x,y)=>(x.at||0)-(y.at||0));
    if(b.ok.length){b.name=norm(b.ok[0].t);b.lastLine=b.ok[b.ok.length-1]}
    b.last=Math.max(0,...b.ok.map(t));b.first=b.ok.length?t(b.ok[0]):Math.min(...b.pend.map(x=>x.at||0));
    b.score=b.ok.reduce((n,x)=>n+rsum(x),0);
  }
  return [...g.values()];
}
function boxHtml(b){
  const merge=S.admin&&b.ok.length?(S.merging===b.k?`<div class="confirm mform"><label for="mTo">Rename this teacher, or pick another teacher to merge both boxes</label><div class="mrow"><input id="mTo" list="teacherList" maxlength="80" autocomplete="off" value="${esc(b.name)}"><button class="danger" data-x="mgo">Save</button><button class="ghost" data-x="mcancel">Cancel</button></div><p class="msg err" id="mMsg"></p></div>`:'<div class="bxa"><button class="ghost" data-x="mopen">Rename / merge</button></div>'):'';
  return `<article class="entry" data-bk="${esc(b.k)}">
    ${b.ok.map(lineHtml).join('')}
    <p class="who">— ${esc(b.name)}</p>
    ${S.admin&&b.ok.length?`<p class="foot">${esc(fmtDate(b.lastLine.ok||b.lastLine.at))} · ${esc(b.lastLine.by||'unknown')}<br>Started by ${esc(b.ok[0].by||'unknown')}</p>`:''}
    ${merge}
    ${b.pend.length?`<div class="pq"><h4>${S.admin?`Waiting for approval (${b.pend.length})`:'Waiting for an admin’s approval'}</h4>${b.pend.map(lineHtml).join('')}</div>`:''}
  </article>`;
}
/* Quote of the day: famous quotes (not from the book), same for everyone, changes at midnight IST */
const DAY_QUOTES=[
['The roots of education are bitter, but the fruit is sweet.','Aristotle'],
['Learning without thought is labour lost; thought without learning is perilous.','Confucius'],
['Real knowledge is to know the extent of one’s ignorance.','Confucius'],
['While we teach, we learn.','Seneca'],
['Arise, awake, and stop not till the goal is reached.','Swami Vivekananda'],
['Education is the manifestation of the perfection already in man.','Swami Vivekananda'],
['The highest education is that which does not merely give us information but makes our life in harmony with all existence.','Rabindranath Tagore'],
['The mind does not require filling like a bottle, but rather, like wood, it only requires kindling.','Plutarch'],
['Knowledge is power.','Francis Bacon'],
['Genius is one per cent inspiration, ninety-nine per cent perspiration.','Thomas Edison'],
['Well begun is half done.','Aristotle'],
['Imagination is more important than knowledge.','Albert Einstein'],
['A journey of a thousand miles begins with a single step.','Laozi'],
['The best way out is always through.','Robert Frost'],
['Lost time is never found again.','Benjamin Franklin'],
['Well done is better than well said.','Benjamin Franklin'],
['Early to bed and early to rise, makes a man healthy, wealthy, and wise.','Benjamin Franklin'],
['Dream, dream, dream. Dreams transform into thoughts and thoughts result in action.','A. P. J. Abdul Kalam'],
['Excellence is a continuous process and not an accident.','A. P. J. Abdul Kalam'],
['The unexamined life is not worth living.','Socrates'],
['No man ever steps in the same river twice.','Heraclitus'],
['Practice is the best of all instructors.','Publilius Syrus'],
['Fortune favours the brave.','Terence'],
['Knowing is not enough; we must apply. Willing is not enough; we must do.','Johann Wolfgang von Goethe'],
['Truth alone triumphs.','Mundaka Upanishad'],
['To teach is to learn twice.','Joseph Joubert'],
['One child, one teacher, one book, one pen can change the world.','Malala Yousafzai'],
['Perseverance, secret of all triumphs.','Victor Hugo'],
['The pen is mightier than the sword.','Edward Bulwer-Lytton'],
['What we learn with pleasure we never forget.','Alfred Mercier'],
['Wonder is the beginning of wisdom.','Socrates'],
['Strength is life, weakness is death.','Swami Vivekananda'],
['It is the mark of an educated mind to be able to entertain a thought without accepting it.','Aristotle'],
['The beginning is the most important part of the work.','Plato'],
['He who would learn to fly one day must first learn to stand and walk and run and climb and dance.','Friedrich Nietzsche'],
['Where the mind is without fear and the head is held high, where knowledge is free.','Rabindranath Tagore'],
['An ounce of practice is worth more than tons of preaching.','Mahatma Gandhi'],
['Our greatest glory is not in never falling, but in rising every time we fall.','Oliver Goldsmith'],
['Do not wait to strike till the iron is hot; but make it hot by striking.','W. B. Yeats'],
['Little strokes fell great oaks.','Benjamin Franklin']
];
function istDay(){const d=new Date(Date.now()+5.5*3600000);return {y:d.getUTCFullYear(),m:d.getUTCMonth(),d:d.getUTCDate()}}
function todayStr(){const t=istDay();return `${t.y}-${t.m+1}-${t.d}`}
function dayQuote(){
  const t=istDay(),dayNo=Math.floor(Date.UTC(t.y,t.m,t.d)/86400000);
  // walk the list in a shuffled order so consecutive days don't repeat until every quote has been used
  const n=DAY_QUOTES.length,cycle=Math.floor(dayNo/n),pos=dayNo%n;
  const order=[...Array(n).keys()];let seed=(cycle*2654435761)>>>0;
  for(let i=n-1;i>0;i--){seed=(seed*1103515245+12345)>>>0;const j=seed%(i+1);[order[i],order[j]]=[order[j],order[i]]}
  const [q,a]=DAY_QUOTES[order[pos]];return {q,t:a};
}
let qotdDay='';
function drawQotd(){
  const el=$('qotd');
  if(S.banned){el.hidden=true;S.qotd=null;return}
  const day=todayStr();if(qotdDay===day&&!el.hidden&&S.qotd)return;
  qotdDay=day;S.qotd=dayQuote();el.hidden=false;
  el.innerHTML=`<p class="ql">Quote of the day</p><blockquote>${esc(S.qotd.q)}</blockquote><p class="qw">— ${esc(S.qotd.t)}</p><button type="button" data-x="shareq">Share</button>`;
}
setInterval(()=>{if(todayStr()!==qotdDay)drawQotd()},60000);
function drawAZ(named){
  const groups=new Map();
  for(const b of [...named].sort((a,c)=>a.name.localeCompare(c.name))){
    const L=(b.name.replace(/^(mr|mrs|ms|miss|dr|sir|madam)\.?\s+/i,'')[0]||'#').toUpperCase();
    const k=/[A-Z]/.test(L)?L:'#';if(!groups.has(k))groups.set(k,[]);groups.get(k).push(b);
  }
  $('az').innerHTML=named.length?[...groups.entries()].map(([L,bs])=>`<div class="azg"><h3>${esc(L)}</h3>${bs.map(b=>`<button type="button" class="azr" data-t="${esc(b.k)}"><span>${esc(b.name)}</span><span>${b.ok.length} ${b.ok.length===1?'line':'lines'}</span></button>`).join('')}</div>`).join(''):'<div class="empty"><strong>No teachers yet</strong>Add the first line to start the book.</div>';
}
let bookSig='';
function drawBookMode(named){
  const pages=[...named].sort((a,c)=>a.name.localeCompare(c.name));
  const sig=pages.map(b=>b.k+':'+b.ok.map(x=>x.rid+x.q).join(',')).join('|');
  const P=$('bkPages');
  if(sig!==bookSig){
    const at=P.clientWidth?Math.round(P.scrollLeft/P.clientWidth):0;
    P.innerHTML=pages.length?pages.map((b,i)=>`<section class="pg" aria-label="Page ${i+1}"><p class="pn">Page ${i+1} of ${pages.length}</p><h3>${esc(b.name)}</h3>${b.ok.map(x=>`<p class="q">${esc(x.q)}</p>`).join('')}</section>`).join(''):'<section class="pg"><h3>The book is empty</h3><p>Add the first line to start it.</p></section>';
    bookSig=sig;requestAnimationFrame(()=>{P.scrollLeft=at*P.clientWidth;bookNum()});
  }
  bookNum();
}
function bookNum(){
  const P=$('bkPages'),n=P.children.length,i=P.clientWidth?Math.min(n-1,Math.round(P.scrollLeft/P.clientWidth)):0;
  $('bkNum').textContent=n?`Page ${i+1} of ${n}`:'';$('bkPrev').disabled=i<=0;$('bkNext').disabled=i>=n-1;
}
function bookGo(d){const P=$('bkPages');P.scrollTo({left:P.scrollLeft+d*P.clientWidth,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'})}
function drawBook(lines){
  S.lastLines=lines;
  const boxes=groupBoxes(lines);
  const okLines=lines.filter(x=>x.st!=='p'),pendN=lines.filter(x=>x.st==='p').length;
  const named=boxes.filter(b=>b.ok.length);
  $('tally').textContent=!S.loaded?'Opening the book…':(okLines.length?`${okLines.length} ${okLines.length===1?'line':'lines'} from ${named.length} ${named.length===1?'teacher':'teachers'}`:'The first page is still blank');
  $('teacherList').innerHTML=named.map(b=>`<option value="${esc(b.name)}">`).join('');
  const wb=$('waitBadge');wb.hidden=!(S.admin&&pendN&&!S.banned);wb.textContent=`${pendN} waiting for approval`;
  if(!S.admin||!pendN)S.waitOnly=false;
  if(S.teacher&&!boxes.some(b=>b.k===S.teacher))S.teacher='';
  drawQotd();
  const L=$('list'),ready=S.loaded&&lines.length&&!S.banned;
  const v=ready?S.view:'boxes';
  for(const t of document.querySelectorAll('#tabs [data-v]'))t.setAttribute('aria-pressed',String(v===t.dataset.v));
  $('tabs').hidden=!ready;
  L.hidden=v!=='boxes';$('az').hidden=v!=='az';$('book').hidden=v!=='book';$('toolsRow').hidden=v!=='boxes'||!ready;
  const fb=$('fbar');
  const tName=S.teacher&&boxes.find(b=>b.k===S.teacher)?.name;
  fb.hidden=!(v==='boxes'&&(tName||S.waitOnly));
  if(!fb.hidden)fb.innerHTML=`<span>${S.waitOnly?'Showing lines waiting for approval':'Showing '+esc(tName)}</span><button type="button" class="ghost" data-x="showall">Show all</button>`;
  if(S.banned){L.innerHTML='';return}
  if(!S.loaded){L.innerHTML='<div class="empty"><strong>Opening the book…</strong>Fetching the latest entries.</div>';return}
  if(!lines.length){L.innerHTML='<div class="empty"><strong>No entries yet</strong>Be the first to write down a teacher’s famous line.</div>';return}
  if(v==='az'){drawAZ(named);return}
  if(v==='book'){drawBookMode(named);return}
  const q=S.q.toLowerCase();
  let view=boxes.filter(b=>(!S.teacher||b.k===S.teacher)&&(!S.waitOnly||b.pend.length)&&(!q||b.name.toLowerCase().includes(q)||[...b.ok,...b.pend].some(x=>x.q.toLowerCase().includes(q)||(S.admin&&(x.by||'').toLowerCase().includes(q)))));
  view.sort(S.sort==='az'?(a,b)=>a.name.localeCompare(b.name):S.sort==='old'?(a,b)=>a.first-b.first:S.sort==='top'?(a,b)=>b.score-a.score||(b.last||b.first)-(a.last||a.first):(a,b)=>(b.last||b.first)-(a.last||a.first));
  if(!view.length){L.innerHTML='<div class="empty"><strong>Nothing matches</strong>Try a different search or teacher.</div>';return}
  L.innerHTML=view.map(boxHtml).join('');
  S.fresh=null;
}
/* share picture */
function wrapText(x,text,maxW){
  const out=[];for(const para of String(text).split('\n')){let cur='';for(const w of para.split(/\s+/).filter(Boolean)){
    let word=w;while(x.measureText(word).width>maxW){let i=word.length-1;while(i>1&&x.measureText(word.slice(0,i)).width>maxW)i--;if(cur){out.push(cur);cur=''}out.push(word.slice(0,i));word=word.slice(i)}
    const t=cur?cur+' '+word:word;if(x.measureText(t).width>maxW&&cur){out.push(cur);cur=word}else cur=t}
    out.push(cur)}
  return out;
}
async function makeShareImage(q,t){
  try{await Promise.all([document.fonts.load('italic 60px Literata'),document.fonts.load('60px "DM Serif Display"')])}catch{}
  const W=1080,H=1350,c=document.createElement('canvas');c.width=W;c.height=H;const x=c.getContext('2d');
  const SERIF='"DM Serif Display", Georgia, serif',BODY='Literata, Georgia, serif';
  x.fillStyle='#c8102e';x.fillRect(0,0,W,H);
  x.fillStyle='#fff';x.fillRect(60,60,W-120,H-120);
  x.strokeStyle='#c8102e';x.lineWidth=3;x.strokeRect(84,84,W-168,H-168);
  x.fillStyle='#c8102e';x.font=`220px ${SERIF}`;x.fillText('“',120,330);
  let size=66,lines;const maxW=W-280,maxH=560;
  do{x.font=`italic ${size}px ${BODY}`;lines=wrapText(x,q,maxW);if(lines.length*size*1.32<=maxH)break;size-=3}while(size>26);
  if(lines.length*size*1.32>maxH){const keep=Math.floor(maxH/(size*1.32));lines=lines.slice(0,keep);lines[keep-1]=lines[keep-1].replace(/\s*\S*$/,'')+'…'}
  const blockH=lines.length*size*1.32+70;let y=Math.max(400,360+((H-300-360)-blockH)/2+size);
  x.fillStyle='#2b0a0c';for(const l of lines){x.fillText(l,140,y);y+=size*1.32}
  x.fillStyle='#c8102e';x.font=`52px ${SERIF}`;
  let tn='— '+t;while(x.measureText(tn).width>maxW&&tn.length>4)tn=tn.slice(0,-2)+'…';
  x.fillText(tn,140,Math.min(y+50,H-300));
  x.fillStyle='#c8102e';x.fillRect(60,H-250,W-120,190);
  x.fillStyle='#fff';x.font=`64px ${SERIF}`;x.fillText('The Red Book',120,H-150);
  x.font=`36px ${BODY}`;x.fillText('Senior Wing',122,H-95);
  return new Promise(r=>c.toBlob(r,'image/png'));
}
let shareBlob=null,shareUrl=null;
async function openShare(q,t){
  $('shareMsg').textContent='Making the picture…';$('shareGo').disabled=true;$('shareGo').textContent=HOOKS.shareLabel;$('shareDlg').hidden=false;
  try{
    shareBlob=await makeShareImage(q,t);if(shareUrl)URL.revokeObjectURL(shareUrl);shareUrl=URL.createObjectURL(shareBlob);
    $('shareImg').src=shareUrl;$('shareMsg').textContent='';$('shareGo').disabled=false;$('shareGo').focus();
  }catch{$('shareMsg').textContent='Couldn’t make the picture on this device.'}
}
$('shareClose').addEventListener('click',()=>{$('shareDlg').hidden=true});
$('shareDlg').addEventListener('click',e=>{if(e.target===$('shareDlg'))$('shareDlg').hidden=true});
$('shareGo').addEventListener('click',async()=>{
  if(!shareBlob||!HOOKS.saveImage)return;
  $('shareMsg').textContent='';
  try{const m=await HOOKS.saveImage(shareBlob,'red-book-quote.png');$('shareMsg').textContent=m||''}catch{$('shareMsg').textContent='Press and hold the picture (or right-click it) to save it.'}
});
/* a tap on any button first lets go of an edit/rename box, so the list can redraw (Safari doesn't move focus to buttons) */
document.addEventListener('click',e=>{if(!e.target.closest('button'))return;const a=document.activeElement;if(a&&['eT','eQ','mTo'].includes(a.id))a.blur()},true);
/* shared clicks: views, reactions, share, merge, filters, book */
$('tabs').addEventListener('click',e=>{const b=e.target.closest('[data-v]');if(!b)return;S.view=b.dataset.v;render();if(S.view==='book')$('bkPages').focus({preventScroll:true})});
$('az').addEventListener('click',e=>{const b=e.target.closest('[data-t]');if(!b)return;S.teacher=b.dataset.t;S.view='boxes';S.waitOnly=false;render();$('list').scrollIntoView({block:'start'})});
$('waitBadge').addEventListener('click',()=>{S.waitOnly=true;S.teacher='';S.view='boxes';render();$('list').scrollIntoView({block:'start'})});
$('fbar').addEventListener('click',e=>{if(!e.target.closest('[data-x=showall]'))return;S.teacher='';S.waitOnly=false;render()});
$('qotd').addEventListener('click',e=>{if(e.target.closest('[data-x=shareq]')&&S.qotd)openShare(S.qotd.q,S.qotd.t)});
$('bkPrev').addEventListener('click',()=>bookGo(-1));$('bkNext').addEventListener('click',()=>bookGo(1));
$('bkPages').addEventListener('scroll',()=>bookNum(),{passive:true});
document.addEventListener('keydown',e=>{if(S.view!=='book'||$('book').hidden||/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName||''))return;if(e.key==='ArrowLeft'){e.preventDefault();bookGo(-1)}if(e.key==='ArrowRight'){e.preventDefault();bookGo(1)}});
$('list').addEventListener('click',async e=>{
  const b=e.target.closest('[data-x]');if(!b)return;const x=b.dataset.x;
  if(x==='react'||x==='share'){
    const id=b.closest('[data-id]')?.dataset.id;const it=(S.lastLines||[]).find(l=>String(l.rid)===id);if(!it)return;
    if(x==='share'){const bx=groupBoxes(S.lastLines).find(g=>g.k===key(it.t));openShare(it.q,bx?.name||norm(it.t));return}
    if(HOOKS.react&&!b.disabled){b.disabled=true;try{await HOOKS.react(it,b.dataset.k)}finally{b.disabled=false}}
    return;
  }
  if(!S.admin)return;
  const bk=b.closest('[data-bk]')?.dataset.bk;
  if(x==='mopen'){S.merging=bk;S.editing=S.confirming=S.banning=null;render();const i=$('mTo');if(i){i.focus();const n=i.value.length;try{i.setSelectionRange(n,n)}catch{}}return}
  if(x==='mcancel'){S.merging=null;render();return}
  if(x==='mgo'){
    const to=norm($('mTo').value);const box=groupBoxes(S.lastLines).find(g=>g.k===bk);
    if(!to){$('mMsg').textContent='Type the teacher’s name.';return}
    if(badWord(to)){$('mMsg').textContent=BAD_MSG;return}
    if(box&&to===box.name){S.merging=null;render();return}
    const target=groupBoxes(S.lastLines).find(g=>g.k===key(to)&&g.k!==bk);
    b.disabled=true;
    try{const n=await HOOKS.merge(bk,target?target.name:to);S.merging=null;S.teacher=key(target?target.name:to);render();
      showToast(target?`Merged into ${target.name} (${n} ${n===1?'line':'lines'} moved).`:`Renamed to ${to}.`,false)}
    catch(err){b.disabled=false;const m=$('mMsg');if(m)m.textContent=err?.error||errText(err)}
  }
});

/* Cloudflare storage for the shared features */
function errText(e){return e?.error||'Something went wrong. Try again.'}
HOOKS.react=async(it,k)=>{
  const was=!!it.my?.[k];const src=S.items.find(x=>x.id===it.id);if(!src)return;
  src.my={...(src.my||{}),[k]:was?0:1};src.r={...(src.r||{l:0,h:0}),[k]:Math.max(0,(src.r?.[k]||0)+(was?-1:1))};render();
  try{const d=await call('POST','/api/react',{id:it.id,kind:k,device:S.device});src.my={...src.my,[k]:d.on?1:0};src.r={...src.r,[k]:d.n};render()}
  catch(err){src.my={...src.my,[k]:was?1:0};src.r={...src.r,[k]:Math.max(0,(src.r?.[k]||0)+(was?1:-1))};render();if(err.status===403){setBanned(true);render()}else showToast(err.error,false)}
};
HOOKS.merge=async(fromKey,toName)=>{const d=await call('POST','/api/merge',{from:fromKey,to:toName});await load();return d.moved||0};
HOOKS.saveImage=async(blob,fn)=>{
  const file=new File([blob],fn,{type:'image/png'});
  if(navigator.canShare&&navigator.canShare({files:[file]})){
    try{await navigator.share({files:[file],title:'The Red Book — Senior Wing'});return ''}catch(e){if(e&&e.name==='AbortError')return ''}
  }
  const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=fn;document.body.appendChild(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(a.href),4000);
  return 'Saved to your downloads — post it on WhatsApp or Instagram from there.';
};
try{const f=new File([new Blob(['x'])],'t.png',{type:'image/png'});if(navigator.canShare&&navigator.canShare({files:[f]}))HOOKS.shareLabel='Share picture'}catch{}

function render() {
  renderBans();
  // Don't redraw the list under someone who is typing in an edit or rename box (background refreshes only).
  if ((S.editing || S.merging) && ['eT', 'eQ', 'mTo'].includes(document.activeElement?.id)) return;
  if (S.failed && !S.items.length) { $('tally').textContent = 'Can’t reach the book right now'; $('list').innerHTML = '<div class="empty"><strong>Still connecting…</strong>The entries can’t be reached yet. They’ll appear as soon as the connection returns.</div>'; return; }
  const lines = S.banned ? [] : S.items.map(it => ({...it, rid: it.id, canBan: !!it.traceable && !it.mine}));
  drawBook(lines);
  if (S.editing) $('eQ')?.focus();
}

function setBanned(v) {
  S.banned = v; $('banScreen').hidden = !v;
  if (v) { $('gate').hidden = true; S.admin = false; S.token = null; S.editing = S.confirming = S.banning = S.merging = null; S.items = []; }
  renderRole();
}
function renderBans() {
  $('banBox').hidden = !S.admin; if (!S.admin) return;
  $('banList').innerHTML = S.bans.length ? S.bans.map(b => `<div class="banrow"><span>${esc(b.name || 'Unknown')} <small>· ${esc(fmtDate(b.at))}</small></span><button class="ghost" data-unban="${esc(b.id)}">Unban</button></div>`).join('') : '<p class="hint" style="margin:6px 0 0">Nobody is banned.</p>';
}
$('banList').addEventListener('click', async e => {
  const b = e.target.closest('button[data-unban]'); if (!b || !S.admin) return;
  const id = b.dataset.unban; const who = S.bans.find(x => x.id === id)?.name || 'They';
  b.disabled = true;
  try { await call('DELETE', '/api/bans/' + encodeURIComponent(id)); S.bans = S.bans.filter(x => x.id !== id); renderBans(); showToast(`${who} can add entries again.`, false); }
  catch (err) { b.disabled = false; showToast(err.error, false); }
});

function renderRole() {
  const r = $('role'); r.hidden = false;
  r.innerHTML = (S.admin ? '<b>Admin</b> · add, edit &amp; remove' : '<b>Member</b> · view &amp; add') +
    ` <button type="button" id="roleSw">${S.admin ? 'Leave admin' : 'Admin sign-in'}</button>`;
  $('reportBtn').hidden = S.admin || S.banned;
  const can = !S.banned;
  $('addBtn').disabled = !can; $('fBy').disabled = $('fTeacher').disabled = $('fLine').disabled = !can;
  $('permNote').textContent = S.banned ? 'An admin has banned you from adding entries.' :
    S.admin ? 'As an admin you can add entries, see who added each one, edit or remove entries, and ban people who add wrong details.' : '';
}

$('fBy').addEventListener('input', e => { if (e.target.value.trim()) e.target.classList.remove('bad'); });
$('fLine').addEventListener('input', e => { $('fCount').textContent = `${e.target.value.length} / 400`; });
$('addForm').addEventListener('submit', async e => {
  e.preventDefault();
  const by = norm($('fBy').value), t = norm($('fTeacher').value), q = $('fLine').value.trim(), m = $('addMsg');
  m.className = 'msg';
  if (!by) { m.className = 'msg err'; m.textContent = 'Add your name — it can’t be left empty.'; $('fBy').classList.add('bad'); $('fBy').focus(); return; }
  $('fBy').classList.remove('bad');
  try { localStorage.setItem('rb_name', by); } catch {}
  if (!t || !q) { m.className = 'msg err'; m.textContent = !t ? 'Add the teacher’s name.' : 'Add the famous line.'; (!t ? $('fTeacher') : $('fLine')).focus(); return; }
  if (badWord(by, t, q)) { m.className = 'msg err'; m.textContent = BAD_MSG; return; }
  $('addBtn').disabled = true; m.textContent = 'Saving…';
  try {
    const d = await call('POST', '/api/entries', {by, t, q, device: S.device});
    if (d.entry) d.entry.by = by;
    if (d.entry) { S.items = [d.entry, ...S.items.filter(x => x.id !== d.entry.id)]; S.fresh = d.entry.id; S.loaded = true; S.failed = false; }
    $('fLine').value = ''; $('fCount').textContent = '0 / 400';
    m.className = 'msg ok'; m.textContent = d.pending ? 'Thanks! Your line has been sent to the admins for approval.' : 'Added to the book.'; render();
  } catch (err) {
    m.className = 'msg err'; m.textContent = err.error;
    if (err.status === 403) { setBanned(true); render(); }
  }
  finally { renderRole(); }
});

$('search').addEventListener('input', e => { S.q = e.target.value; render(); });
$('sort').addEventListener('change', e => { S.sort = e.target.value; render(); });
$('chips').addEventListener('click', e => { const b = e.target.closest('.chip'); if (!b) return; S.teacher = b.dataset.t; render(); });

function showToast(text, undo) {
  $('toastMsg').textContent = text; $('undoBtn').hidden = !undo; $('toast').hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { $('toast').hidden = true; lastRemoved = null; }, 7000);
}
$('undoBtn').addEventListener('click', async () => {
  const it = lastRemoved; if (!it) return; lastRemoved = null; $('toast').hidden = true;
  try { await call('PUT', '/api/entries/' + encodeURIComponent(it.id), {...it, restore: true}); S.items = [it, ...S.items]; S.fresh = it.id; render(); }
  catch (err) { showToast(err.error, false); }
});

$('list').addEventListener('click', async e => {
  const b = e.target.closest('button[data-a]'); if (!b || !S.admin) return;
  const id = b.closest('[data-id]').dataset.id; const a = b.dataset.a;
  const it = S.items.find(x => x.id === id);
  if (a === 'approve') {
    b.disabled = true;
    try {
      await call('POST', '/api/entries/' + encodeURIComponent(id) + '/approve');
      if (it) { delete it.st; it.ok = Date.now(); } S.fresh = id; render(); showToast('Line approved and added to the box.', false);
    } catch (err) { b.disabled = false; showToast(err.error, false); }
    return;
  }
  if (a === 'reject') { S.confirming = id; S.banning = S.editing = S.merging = null; render(); return; }
  if (a === 'edit') { S.editing = id; S.confirming = S.banning = S.merging = null; render(); return; }
  if (a === 'cancel') { S.editing = null; $('list').innerHTML = ''; render(); return; }
  if (a === 'del') { S.confirming = id; S.banning = S.editing = S.merging = null; render(); return; }
  if (a === 'ban') { S.banning = id; S.confirming = S.editing = S.merging = null; render(); return; }
  if (a === 'no') { S.confirming = S.banning = null; render(); return; }
  if (a === 'banall' || a === 'banonly') {
    b.disabled = true;
    try {
      const r = await call('POST', '/api/bans', {entryId: id, removeEntries: a === 'banall'});
      S.banning = null; showToast(`${it?.by || 'They'} can no longer add entries${r.removed ? ` · ${r.removed} removed` : ''}.`, false);
      await load();
    } catch (err) { b.disabled = false; showToast(err.error, false); }
    return;
  }
  if (!it) return;
  if (a === 'save') {
    const t = norm($('eT').value), q = $('eQ').value.trim();
    if (!t || !q) { $('eMsg').textContent = 'Both the teacher’s name and the line are needed.'; return; }
    if (badWord(t, q)) { $('eMsg').textContent = BAD_MSG; return; }
    b.disabled = true;
    try {
      await call('PUT', '/api/entries/' + encodeURIComponent(id), {t, q, at: it.at});
      Object.assign(it, {t, q, ed: Date.now()}); S.editing = null; $('list').innerHTML = ''; render(); showToast('Entry updated.', false);
    } catch (err) { b.disabled = false; const m = $('eMsg'); if (m) m.textContent = err.error; }
    return;
  }
  if (a === 'yes') {
    b.disabled = true;
    try {
      await call('DELETE', '/api/entries/' + encodeURIComponent(id));
      S.items = S.items.filter(x => x.id !== id); S.confirming = null; lastRemoved = it; render(); showToast(it.st === 'p' ? 'Line rejected.' : 'Line removed.', true);
    } catch (err) { b.disabled = false; showToast(err.error, false); }
  }
});

/* ---- "Are you an admin?" gate ---- */
const gm = t => { $('gMsg').textContent = t; };
function showGate() { $('gate').hidden = false; $('gAsk').hidden = false; $('gPw').hidden = true; gm(''); setTimeout(() => $('gYes').focus(), 30); }
function closeGate() { $('gate').hidden = true; renderRole(); render(); }
$('gYes').addEventListener('click', () => {
  if (S.banned) return;
  $('gAsk').hidden = true; $('gPw').hidden = false; gm(''); $('gPass').value = '';
  $('gPwHint').textContent = 'Enter the admin password.'; setTimeout(() => $('gPass').focus(), 30);
});
$('gNo').addEventListener('click', () => { S.admin = false; S.token = null; closeGate(); });
$('gBack').addEventListener('click', showGate);
$('gPw').addEventListener('submit', async e => {
  e.preventDefault(); const pw = $('gPass').value, go = $('gGo');
  if (!pw) { gm('Enter the password.'); return; }
  go.disabled = true; gm('Checking…');
  try {
    const d = await call('POST', '/api/admin/login', {password: pw});
    S.token = d.token; S.admin = true; closeGate(); showToast('Welcome, admin.', false); load();
  } catch (err) { gm(err.error); $('gPass').value = ''; $('gPass').focus(); }
  finally { go.disabled = false; }
});
$('role').addEventListener('click', e => {
  if (!e.target.closest('#roleSw')) return;
  if (S.admin) { S.admin = false; S.token = null; S.editing = S.confirming = null; renderRole(); render(); showToast('Admin mode off.', false); }
  else showGate();
});

/* ---- Report a problem ---- */
function openReport() {
  $('rMsgStatus').className = 'msg'; $('rMsgStatus').textContent = ''; $('rSend').disabled = false;
  try { if (!$('rName').value) $('rName').value = localStorage.getItem('rb_name') || ''; } catch {}
  $('reportDlg').hidden = false; setTimeout(() => $('rMsg').focus(), 30);
}
$('reportBtn').addEventListener('click', openReport);
$('rCancel').addEventListener('click', () => { $('reportDlg').hidden = true; });
$('reportForm').addEventListener('submit', async e => {
  e.preventDefault();
  const message = $('rMsg').value.trim(), name = norm($('rName').value), st = $('rMsgStatus');
  if (!message) { st.textContent = 'Please describe the problem.'; $('rMsg').focus(); return; }
  $('rSend').disabled = true; st.textContent = 'Sending…';
  try {
    await call('POST', '/api/report', {message, name, device: S.device});
    $('rMsg').value = ''; $('reportDlg').hidden = true; showToast('Thanks — your report was sent to the book’s owner.', false);
  } catch (err) {
    st.textContent = err.error;
    if (err.status === 403) { $('reportDlg').hidden = true; setBanned(true); render(); }
  } finally { $('rSend').disabled = false; }
});

try { $('fBy').value = localStorage.getItem('rb_name') || ''; } catch {}
renderRole(); render(); load();
polling = setInterval(() => { if (!document.hidden) load(); }, 15000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
setTimeout(() => $('gYes').focus(), 30);
}
