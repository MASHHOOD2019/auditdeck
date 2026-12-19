'use strict';
/* AuditDeck frontend — SPA hash routes, real API only, SAMPLE labelled where illustrative. */
var $=function(s,r){return (r||document).querySelector(s)};
var $$=function(s,r){return Array.prototype.slice.call((r||document).querySelectorAll(s))};
function esc(v){return String(v==null?'':v).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
function isObj(v){return v&&typeof v==='object'&&!Array.isArray(v)}
function arr(v){return Array.isArray(v)?v:[]}
function num(v,d){var n=Number(v);return isFinite(n)?n:(d==null?null:d)}
function fmtMs(v){var n=num(v);if(n==null)return'—';if(n>=1000)return (n/1000).toFixed(2).replace(/0+$/,'').replace(/\.$/,'')+'s';return Math.round(n)+'ms'}
function fmtDate(v){if(!v)return'—';var d=new Date(v);return isNaN(d)?String(v):d.toLocaleString(undefined,{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'})}
function host(u){try{return new URL(u).hostname}catch(e){return String(u||'—')}}
var CAT_LABELS={seo:'SEO',bestpractices:'Best Practices','best practices':'Best Practices',performance:'Performance',accessibility:'Accessibility',links:'Links',claims:'Claims',security:'Security',content:'Content',mobile:'Mobile',general:'General'};
function catLabel(k){var raw=String(k==null?'':k).trim();if(!raw)return'—';var key=raw.toLowerCase().replace(/[_-]+/g,' ');if(CAT_LABELS[key])return CAT_LABELS[key];if(CAT_LABELS[key.replace(/\s+/g,'')])return CAT_LABELS[key.replace(/\s+/g,'')];return key.replace(/([a-z])([A-Z])/g,'$1 $2').replace(/\b\w/g,function(c){return c.toUpperCase()}).replace(/\bSeo\b/g,'SEO')}
function plural(n,one,many){return n+' '+(Number(n)===1?one:(many||one+'s'))}
function toast(msg){var t=$('#toast');t.textContent=msg;t.classList.add('show');clearTimeout(t._h);t._h=setTimeout(function(){t.classList.remove('show')},3400)}

/* ---------- settings / accent ---------- */
var ACCENTS={purple:{name:'Violet',a:'#7C3AED',b:'#6D28D9',soft:'#A78BFA'},blue:{name:'Blue',a:'#2563EB',b:'#1D4ED8',soft:'#60A5FA'},green:{name:'Green',a:'#16A34A',b:'#059669',soft:'#4ADE80'},amber:{name:'Amber',a:'#D97706',b:'#B45309',soft:'#FBBF24'},red:{name:'Red',a:'#DC2626',b:'#991B1B',soft:'#F87171'},cyan:{name:'Cyan',a:'#0891B2',b:'#0E7490',soft:'#22D3EE'}};
var settings={accent:'purple',blur:20,animations:true};
try{Object.assign(settings,JSON.parse(localStorage.getItem('auditdeck-settings')||'{}'))}catch(e){}
function applySettings(save){
  if(!ACCENTS[settings.accent])settings.accent='purple';
  var ac=ACCENTS[settings.accent],r=document.documentElement.style;
  document.documentElement.dataset.accent=settings.accent;
  r.setProperty('--accent',ac.a);r.setProperty('--accent-2',ac.b);r.setProperty('--accent-soft',ac.soft);
  r.setProperty('--glass-blur',(num(settings.blur,20))+'px');
  document.documentElement.classList.toggle('no-anim',!settings.animations);
  if(save!==false){try{localStorage.setItem('auditdeck-settings',JSON.stringify(settings))}catch(e){}}
}
applySettings(false);
function motionOK(){return settings.animations&&!window.matchMedia('(prefers-reduced-motion: reduce)').matches}

/* ---------- API ---------- */
function api(path,opts){
  return fetch(path,Object.assign({headers:{'Content-Type':'application/json'}},opts||{})).then(function(res){
    return res.text().then(function(txt){
      var data=null;try{data=txt?JSON.parse(txt):null}catch(e){}
      if(!res.ok)throw new Error((data&&(data.error||data.message))||('Request failed ('+res.status+')'));
      return data;
    });
  });
}
var cache={};
function getAudit(id,force){
  if(!force&&cache[id])return Promise.resolve(cache[id]);
  return api('/api/audit/'+encodeURIComponent(id)).then(function(d){cache[id]=d;try{localStorage.setItem('auditdeck-last',id)}catch(e){}return d});
}
function resultOf(a){return (a&&isObj(a.result))?a.result:{}}
function findingsOf(a){return arr(resultOf(a).findings)}
function sevKey(s){s=String(s||'info').toLowerCase();return['critical','high','medium','low'].indexOf(s)>=0?s:(s==='warn'||s==='warning'?'medium':'info')}
function sevCounts(list){var c={critical:0,high:0,medium:0,low:0};list.forEach(function(f){var k=sevKey(f.severity);if(c[k]!=null)c[k]++});return c}
function lastId(){try{return localStorage.getItem('auditdeck-last')}catch(e){return null}}

/* ---------- animation helpers (GSAP / Anime.js / Motion, all guarded) ---------- */
function animateIn(scope){
  var els=$$('.reveal',scope||document);
  if(!motionOK()){els.forEach(function(e){e.style.opacity=1});return}
  if(window.gsap){gsap.to(els,{opacity:1,y:0,duration:.65,stagger:.05,ease:'power3.out',overwrite:true,startAt:{y:26}})}
  else if(window.anime){anime({targets:els,opacity:[0,1],translateY:[26,0],duration:750,delay:anime.stagger(70),easing:'easeOutCubic'})}
  else els.forEach(function(e){e.style.opacity=1});
  $$('.bar i',scope||document).forEach(function(b){var w=b.style.width;b.style.width='0';requestAnimationFrame(function(){b.style.transition='width 1s cubic-bezier(.22,1,.36,1)';b.style.width=w})});
}
function countUp(el,target,suffix){
  if(!el)return;target=num(target,0);
  if(!motionOK()){el.textContent=Math.round(target)+(suffix||'');return}
  if(window.anime){var o={v:0};anime({targets:o,v:target,duration:1300,easing:'easeOutExpo',update:function(){el.textContent=Math.round(o.v)+(suffix||'')}});return}
  var t0=performance.now();(function tick(t){var p=Math.min(1,(t-t0)/1200);el.textContent=Math.round(target*(1-Math.pow(1-p,3)))+(suffix||'');if(p<1)requestAnimationFrame(tick)})(t0);
}
function scramble(el,text){
  if(!el)return;if(!motionOK()){el.textContent=text;return}
  var chars='░▒▓█<>/\\|#',frame=0;
  var iv=setInterval(function(){frame++;var done=Math.floor(frame/2);
    el.textContent=text.split('').map(function(c,i){return i<done||c===' '?c:chars[Math.floor(Math.random()*chars.length)]}).join('');
    if(done>=text.length){clearInterval(iv);el.textContent=text}},34);
}
function micro(el){
  if(!el||!motionOK())return;
  var M=window.Motion||window.motion;
  if(M&&typeof M.animate==='function'){try{M.animate(el,{scale:[.97,1]},{duration:.35,easing:'ease-out'});return}catch(e){}}
  if(el.animate)el.animate([{transform:'scale(.97)'},{transform:'scale(1)'}],{duration:300,easing:'ease-out'});
}
function heroAnim(){
  if(!motionOK()){$$('.reveal').forEach(function(e){e.style.opacity=1});return}
  if(window.gsap){
    try{gsap.registerPlugin(window.ScrollTrigger,window.SplitText)}catch(e){}
    var tl=gsap.timeline({defaults:{ease:'power4.out'}});
    var title=$('.hero-title');
    if(window.SplitText&&title){
      try{var split=new SplitText(title,{type:'lines,words'});gsap.set(title,{opacity:1});
        tl.from(split.lines,{yPercent:110,opacity:0,duration:1,stagger:.12});}
      catch(e){tl.from(title,{y:60,opacity:0,duration:1})}
    }else if(title)tl.from(title,{y:60,opacity:0,duration:1});
    tl.from('.hero-sub',{y:26,opacity:0,filter:'blur(8px)',duration:.8},'-=.55')
      .from('.urlbar',{y:22,opacity:0,scale:.98,duration:.7},'-=.5')
      .from('.checks',{opacity:0,duration:.6},'-=.4')
      .from('.preview',{y:44,opacity:0,rotateX:10,transformPerspective:1100,duration:1.05,clearProps:'transform'},'-=.85');
    tl.eventCallback('onComplete',function(){gsap.set('.hero-sub,.urlbar,.checks,.preview',{clearProps:'transform,filter,opacity'})});
    setTimeout(function(){if(window.gsap)gsap.set('.hero-sub,.urlbar,.checks,.preview',{clearProps:'transform,filter,opacity'})},3200);
    gsap.to('.b1',{x:-34,y:28,duration:14,yoyo:true,repeat:-1,ease:'sine.inOut'});
    gsap.to('.b2',{x:36,y:-24,duration:16,yoyo:true,repeat:-1,ease:'sine.inOut'});
    gsap.to('.b3',{x:-24,y:-32,duration:18,yoyo:true,repeat:-1,ease:'sine.inOut'});
    if(window.ScrollTrigger){
      $$('.scroll-reveal').forEach(function(el){
        gsap.fromTo(el,{opacity:0,y:34,filter:'blur(6px)'},{opacity:1,y:0,filter:'blur(0px)',duration:.85,ease:'power3.out',
          scrollTrigger:{trigger:el,start:'top 86%'}});
      });
    }else $$('.scroll-reveal').forEach(function(e){e.style.opacity=1});
  }else animateIn(document);
}
document.addEventListener('click',function(e){var b=e.target.closest('.btn,.chip,.seg button');if(b)micro(b)});

/* ---------- shared pieces ---------- */
function logo(){return '<a class="logo" href="#/" aria-label="AuditDeck home"><span class="logo-mark">⬢</span><span class="logo-text">Audit<span>Deck</span></span></a>'}
function sevBadge(s){var k=sevKey(s);return '<span class="sev sev-'+k+'">● '+esc(k==='info'?'Info':k)+'</span>'}
function ringHTML(score,size){
  var s=num(score),r=84,c=2*Math.PI*r,pct=s==null?0:Math.max(0,Math.min(100,s))/100;
  return '<div class="ring '+(size==='big'?'big-ring':'')+'"><svg width="100%" height="100%" viewBox="0 0 200 200">'
  +'<circle cx="100" cy="100" r="'+r+'" fill="none" stroke="rgba(255,255,255,.09)" stroke-width="15"/>'
  +'<circle class="ring-arc" cx="100" cy="100" r="'+r+'" fill="none" stroke="url(#rg)" stroke-width="15" stroke-linecap="round" stroke-dasharray="'+c+'" stroke-dashoffset="'+(c*(1-pct))+'" style="filter:drop-shadow(0 0 14px var(--accent))"/>'
  +'<defs><linearGradient id="rg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="var(--accent-soft)"/><stop offset="1" stop-color="var(--accent)"/></linearGradient></defs></svg>'
  +'<div class="ring-num"><span><span class="count" data-count="'+(s==null?0:Math.round(s))+'">'+(s==null?'—':Math.round(s))+'</span><small> / 100</small></span></div></div>';
}
function animateRings(scope){
  $$('.count',scope||document).forEach(function(el){if(el.textContent!=='—')countUp(el,el.dataset.count)});
  if(motionOK()&&window.gsap)$$('.ring-arc',scope||document).forEach(function(a){
    var target=a.getAttribute('stroke-dashoffset'),full=a.getAttribute('stroke-dasharray');
    gsap.fromTo(a,{strokeDashoffset:full},{strokeDashoffset:target,duration:1.4,ease:'power3.out'});
  });
}
function catBars(cats){
  if(!isObj(cats)||!Object.keys(cats).length)return '<p class="muted small">Category scores were not returned for this audit.</p>';
  return Object.keys(cats).map(function(k){
    var v=isObj(cats[k])?num(cats[k].score):num(cats[k]);
    return '<div class="catbar"><span>'+esc(catLabel(k))+'</span><b>'+(v==null?'—':Math.round(v))+'</b><span class="bar"><i style="width:'+(v==null?0:Math.max(0,Math.min(100,v)))+'%"></i></span></div>';
  }).join('');
}
function captureHTML(url,label,phone){
  if(!url)return '<div class="capture"><div class="capture-empty">No '+esc(label.toLowerCase())+' capture was returned for this audit.<br><span class="small">AuditDeck never substitutes a stock image for evidence.</span></div></div>';
  var img='<div class="capture"><img src="'+esc(url)+'" alt="'+esc(label)+' screenshot captured by AuditDeck" loading="lazy" onerror="this.parentNode.innerHTML=\'<div class=&quot;capture-empty&quot;>Capture could not be loaded.</div>\'"></div>';
  return phone?'<div class="phone">'+img+'</div>':img;
}
function bottomNav(active,id){
  var base=id?('/'+id):'';
  var items=[['home','⌂','Home','#/'],['findings','▤','Findings','#/findings'+base],['dashboard','▦','Report','#/dashboard'+base],['history','◷','History','#/history'],['settings','⚙','Settings','#/settings']];
  return '<nav class="bottom-nav glass" aria-label="Mobile">'+items.map(function(i){
    return '<a href="'+i[3]+'" class="'+(active===i[0]?'active':'')+'"><span class="ic">'+i[1]+'</span>'+i[2]+'</a>'}).join('')+'</nav>';
}
function shell(active,id,title,sub,actions,body){
  var base=id?('/'+id):'';
  var links=[['dashboard','▦','Overview','#/dashboard'+base],['findings','▤','Findings','#/findings'+base],['screenshots','▣','Screenshots','#/screenshots'+base],['performance','◔','Performance','#/performance'+base],['accessibility','♿','Accessibility','#/accessibility'+base],['claims','⚖','Claims','#/claims'+base]];
  return '<div class="shell"><aside class="sidebar">'+logo()
  +'<div class="side-label">AUDIT</div>'+links.map(function(l){return '<a class="side-link '+(active===l[0]?'active':'')+'" href="'+l[3]+'"><span>'+l[1]+'</span>'+l[2]+'</a>'}).join('')
  +'<div class="side-label">WORKSPACE</div>'
  +'<a class="side-link '+(active==='history'?'active':'')+'" href="#/history"><span>◷</span>History</a>'
  +'<a class="side-link '+(active==='settings'?'active':'')+'" href="#/settings"><span>⚙</span>Settings</a>'
  +'<a class="side-link" href="#/"><span>＋</span>New audit</a>'
  +'<div class="side-foot card" style="padding:16px"><b>Evidence first</b><p class="muted small" style="margin:7px 0 0;line-height:1.55">Every finding ships with the exact quote, page and fix. No evidence, no finding.</p></div>'
  +'<p class="muted small" style="margin:14px 12px 0">Built by <b style="color:#fff">Mashhood Ali</b></p></aside>'
  +'<main class="main"><div class="page-head"><div><h1>'+esc(title)+'</h1>'+(sub?'<p class="muted" style="margin:9px 0 0">'+sub+'</p>':'')+'</div>'
  +(actions?'<div class="head-actions">'+actions+'</div>':'')+'</div>'+body+'</main></div>'+bottomNav(active,id);
}
function exportActions(id){
  return '<a class="btn" href="/api/audit/'+encodeURIComponent(id)+'/report.html" target="_blank" rel="noopener">HTML report</a>'
  +'<a class="btn btn-primary" href="/api/audit/'+encodeURIComponent(id)+'/report.pdf" target="_blank" rel="noopener">⬇ Download PDF</a>';
}
function loadingShell(active,title){
  return shell(active,null,title,'Loading live audit data…','',
    '<div class="grid g2"><div class="card"><div class="skeleton" style="height:180px"></div></div><div class="card"><div class="skeleton" style="height:180px"></div></div></div><div class="card" style="margin-top:18px"><div class="skeleton" style="height:120px"></div></div>');
}
function errorShell(active,title,msg,id){
  return shell(active,id||null,title,'','',
    '<div class="card error-box reveal"><h3>Could not load this audit</h3><p class="muted">'+esc(msg)+'</p>'
    +'<p style="margin-top:22px"><a class="btn btn-primary" href="#/">Run a new audit</a> <a class="btn" href="#/history">View history</a></p></div>');
}
function needAudit(active,title){
  var id=lastId();
  if(id){location.hash='#/'+active+'/'+id;return true}
  $('#app').innerHTML=shell(active,null,title,'No audit selected yet.','',
    '<div class="card empty reveal"><h3>No audit yet</h3><p class="muted">Run your first audit and the full report will appear here — score, findings, captures and evidence.</p><p style="margin-top:22px"><a class="btn btn-primary" href="#/">Run an audit →</a></p></div>');
  animateIn(document);return true;
}
function withAudit(active,title,id,render){
  if(!id)return needAudit(active,title);
  $('#app').innerHTML=loadingShell(active,title);
  getAudit(id).then(function(a){
    if(a&&a.status&&a.status!=='done'&&a.status!=='complete'&&a.status!=='completed'&&a.status!=='error'&&a.status!=='failed'){
      location.hash='#/audit/'+id;return;
    }
    render(a);
  }).catch(function(e){$('#app').innerHTML=errorShell(active,title,e.message,id);animateIn(document)});
}

/* ---------- landing ---------- */
function samplePreview(){
  var rows=[['critical','Low contrast text','Buttons / hero section'],['high','Missing alt text','Images without descriptions'],['medium','Slow largest paint','Homepage hero image'],['low','Meta description missing','Global / SEO']];
  return '<div class="preview glass" id="previewPanel"><div class="preview-head"><div><b>Website Audit</b><div class="muted small">Illustrative layout — run an audit for real results</div></div><span class="sample-tag">SAMPLE</span></div>'
  +'<div class="preview-grid"><div class="card ring-wrap">'+ringHTML(87)+'<div class="muted small" style="margin-top:8px">Overall score</div>'
  +catBars({performance:82,accessibility:91,seo:88,'best practices':85})+'</div>'
  +'<div><div style="display:flex;justify-content:space-between;margin-bottom:12px"><b>Findings</b><span class="muted small">Evidence attached to each one</span></div>'
  +rows.map(function(r){return '<div class="find-row">'+sevBadge(r[0])+'<div><b>'+r[1]+'</b><div class="muted small">'+r[2]+'</div></div><span style="margin-left:auto" class="muted">▣</span></div>'}).join('')
  +'<div class="find-row" style="justify-content:space-between"><span class="muted small">Desktop + mobile captures</span><b class="small" style="color:var(--accent-soft)">Included in every report</b></div>'
  +'</div></div></div>';
}
function realPreview(a){
  var r=resultOf(a),list=findingsOf(a).slice(0,4),id=a.id;
  return '<div class="preview glass" id="previewPanel"><div class="preview-head"><div><b>'+esc(r.siteName||host(a.url))+'</b><div class="muted small">'+esc(a.url||'')+' · latest real audit</div></div><span class="pill"><span class="dot"></span>Live result</span></div>'
  +'<div class="preview-grid"><div class="card ring-wrap">'+ringHTML(r.score)+'<div class="muted small" style="margin-top:8px">Overall score</div>'+catBars(r.categoryScores)+'</div>'
  +'<div><div style="display:flex;justify-content:space-between;margin-bottom:12px"><b>Findings</b><a class="small" style="color:var(--accent-soft);font-weight:800" href="#/dashboard/'+esc(id)+'">Open report →</a></div>'
  +(list.length?list.map(function(f){return '<a class="find-row" href="#/finding/'+esc(id)+'/'+esc(f.id)+'">'+sevBadge(f.severity)+'<div><b>'+esc(f.title)+'</b><div class="muted small">'+esc(f.category?catLabel(f.category):'')+'</div></div><span style="margin-left:auto" class="muted">›</span></a>'}).join('')
    :'<div class="find-row">No findings were returned for the latest audit.</div>')
  +'</div></div></div>';
}
function viewLanding(){
  var feats=[
    ['⬢','Evidence, not opinions','Every finding carries the exact quote from the page, the affected URLs and a concrete fix — so anyone can verify it in seconds.'],
    ['▣','Desktop + mobile captures','Real screenshots at desktop and phone widths, side by side with a drag compare, so layout problems are visible, not described.'],
    ['◔','Performance that matters','TTFB, first paint, largest paint and layout shift, plus a resource waterfall showing exactly what is slowing the page down.'],
    ['♿','Accessibility checks','Automated axe checks for contrast, labels, alt text and structure — reported honestly as automated checks, never as certification.'],
    ['⚖','Claim mismatch detection','AuditDeck compares what a page promises against what another page says, and stamps the contradiction with both quotes side by side.'],
    ['⬇','Reports you can send','One click exports a polished PDF or HTML report with score, findings, evidence and captures — ready to hand to a client or a team.']];
  $('#app').innerHTML=
  '<header class="topnav glass">'+logo()+'<nav><a href="#features" data-scroll="features">Features</a><a href="#how" data-scroll="how">How it works</a><a href="#/history">History</a><a href="#/settings">Settings</a></nav>'
  +'<a class="btn btn-primary" href="#audit-url" data-focus-url>Get started →</a></header>'
  +'<div class="wrap"><section class="hero"><div>'
  +'<span class="eyebrow"><span class="dot"></span>WEBSITE QA · ACCESSIBILITY · SEO · PERFORMANCE</span>'
  +'<h1 class="hero-title">Audit any<br>website.<br>Prove <span class="grad">every<br>finding.</span></h1>'
  +'<p class="hero-sub">Run a full QA sweep of any public website. Get a visual score, prioritized issues, and screenshot-level evidence for every single finding — no guesswork.</p>'
  +'<form class="urlbar glass" id="auditForm"><input id="audit-url" type="text" inputmode="url" autocomplete="url" placeholder="https://yourwebsite.com" aria-label="Website URL to audit"><button class="btn btn-primary" type="submit" id="runBtn">Run Audit ➤</button></form>'
  +'<div class="checks"><span><b>✓</b> No sign-up</span><span><b>✓</b> Real browser captures</span><span><b>✓</b> Accessibility · Core Web Vitals · SEO · Links · Claims</span></div>'
  +'<p class="muted small" id="formError" style="color:var(--crit);min-height:18px"></p>'
  +'</div><div id="previewSlot">'+samplePreview()+'</div></section>'
  +'<section class="section" id="features"><span class="eyebrow">WHAT IT CHECKS</span><h2 class="scroll-reveal">One sweep.<br>Every angle covered.</h2>'
  +'<p class="muted" style="max-width:640px;line-height:1.65">Findings are ranked by severity and grouped by category, so the fix that matters most is always first.</p>'
  +'<div class="feat-grid">'+feats.map(function(f){return '<article class="card feat scroll-reveal"><div class="ico">'+f[0]+'</div><h3>'+f[1]+'</h3><p>'+f[2]+'</p></article>'}).join('')+'</div></section>'
  +'<section class="section" id="how"><span class="eyebrow">HOW IT WORKS</span><h2 class="scroll-reveal">Paste a URL.<br>Get proof back.</h2>'
  +'<div class="steps">'
  +'<article class="card feat scroll-reveal"><div class="step-num">01</div><h3>Run the audit</h3><p>AuditDeck loads the site in a real browser, crawls its public pages and captures desktop and mobile screenshots.</p></article>'
  +'<article class="card feat scroll-reveal"><div class="step-num">02</div><h3>Read the evidence</h3><p>Each finding shows the exact words or element found, why it matters, which pages are affected and how to fix it.</p></article>'
  +'<article class="card feat scroll-reveal"><div class="step-num">03</div><h3>Export and fix</h3><p>Download the PDF or HTML report, work the list top-down, then re-run the audit to prove the score moved.</p></article>'
  +'</div></section></div>'
  +'<footer class="site"><div class="wrap" style="display:flex;flex-wrap:wrap;gap:18px;justify-content:space-between;align-items:center">'
  +'<div>'+logo()+'<p class="small" style="margin:12px 0 0">Audit any website. Prove every finding.</p></div>'
  +'<p class="small" style="margin:0">Built by <b style="color:#fff">Mashhood Ali</b> · <a href="https://github.com/MASHHOOD2019" target="_blank" rel="noopener">GitHub — MASHHOOD2019</a> · <a href="https://www.linkedin.com/in/mashhood-ali-514862296" target="_blank" rel="noopener">LinkedIn — mashhood-ali-514862296</a></p>'
  +'</div></footer>'+bottomNav('home',lastId());
  heroAnim();animateRings(document);
  $$('[data-scroll]').forEach(function(a){a.addEventListener('click',function(e){e.preventDefault();var t=document.getElementById(a.dataset.scroll);if(t)t.scrollIntoView({behavior:motionOK()?'smooth':'auto'})})});
  $$('[data-focus-url]').forEach(function(a){a.addEventListener('click',function(e){e.preventDefault();$('#audit-url').focus();window.scrollTo({top:0,behavior:motionOK()?'smooth':'auto'})})});
  $('#auditForm').addEventListener('submit',function(e){
    e.preventDefault();
    var raw=$('#audit-url').value.trim(),err=$('#formError'),btn=$('#runBtn');
    if(!raw){err.textContent='Paste a website URL first — for example https://example.com';return}
    var url=/^https?:\/\//i.test(raw)?raw:'https://'+raw;
    try{new URL(url)}catch(x){err.textContent='That does not look like a valid URL. Check it and try again.';return}
    err.textContent='';btn.disabled=true;btn.textContent='Starting audit…';
    api('/api/audit',{method:'POST',body:JSON.stringify({url:url})}).then(function(d){
      if(!d||!d.id)throw new Error('The server did not return an audit id.');
      location.hash='#/audit/'+d.id;
    }).catch(function(ex){btn.disabled=false;btn.textContent='Run Audit ➤';err.textContent='Could not start the audit: '+ex.message});
  });
  /* swap SAMPLE for the last real audit when one exists */
  api('/api/history').then(function(list){
    list=arr(list);
    var done=list.filter(function(h){return h&&h.id&&h.score!=null&&String(h.status||'done').toLowerCase()!=='error'});
    function isLocal(u){var hn=host(u).toLowerCase();return hn==='localhost'||hn==='::1'||hn==='[::1]'||/^127\./.test(hn)||/\.local$/.test(hn)}
    /* public face: latest real NON-localhost audit first; localhost only if nothing else */
    var latest=done.filter(function(h){return !isLocal(h.url)})[0]||done[0];
    if(!latest)return;
    return getAudit(latest.id).then(function(a){
      var slot=$('#previewSlot');if(!slot||!a||resultOf(a).score==null)return;
      slot.innerHTML=realPreview(a);animateRings(slot);animateIn(slot);
    });
  }).catch(function(){/* SAMPLE stays, labelled */});
}

/* ---------- audit running ---------- */
var pollTimer=null;
function stopPoll(){if(pollTimer){clearTimeout(pollTimer);pollTimer=null}}
function viewRunning(id){
  stopPoll();
  $('#app').innerHTML=shell('dashboard',id,'Audit running','Live steps from the audit engine — nothing here is estimated.',exportActions(id),
    '<div class="grid" style="grid-template-columns:1.15fr .85fr" id="runGrid"><div class="card reveal"><div class="spinner"></div>'
    +'<h3 style="text-align:center;margin:0 0 6px" id="runUrl">Starting…</h3><p class="muted small" style="text-align:center" id="runStatus">Contacting the audit engine</p>'
    +'<div id="runSteps" style="margin-top:24px"></div></div>'
    +'<div><div class="console reveal" id="runConsole">auditdeck — waiting for engine output…</div>'
    +'<div class="card reveal" style="margin-top:18px"><b>What happens next</b><p class="muted small" style="line-height:1.65;margin:9px 0 0">When the sweep finishes you land on the dashboard: score ring, severity cards, findings table and the desktop + mobile captures. If a step fails, it is shown as failed — never hidden.</p></div></div></div>');
  animateIn(document);
  var seen={};
  function render(a){
    var r=resultOf(a),steps=arr(a.steps);
    $('#runUrl').textContent=r.siteName||host(a.url)||'Auditing';
    $('#runStatus').textContent=(a.url||'')+' · status: '+(a.status||'running');
    if(steps.length){
      $('#runSteps').innerHTML=steps.map(function(s,i){
        var st=String(s.state||s.status||'pending').toLowerCase();
        var cls=st==='done'||st==='complete'||st==='completed'||st==='passed'?'done':(st==='running'||st==='active'?'running':(st==='failed'||st==='error'?'failed':''));
        var icon=cls==='done'?'✓':(cls==='failed'?'✕':(cls==='running'?'◌':(i+1)));
        return '<div class="run-step '+cls+'"><span class="st">'+icon+'</span><div><b>'+esc(s.name||('Step '+(i+1)))+'</b>'
        +(s.detail?'<div class="muted small">'+esc(s.detail)+'</div>':'')+'</div>'
        +'<span class="muted small mono" style="margin-left:auto">'+(s.durationMs!=null?fmtMs(s.durationMs):esc(st))+'</span></div>';
      }).join('');
      var lines=steps.map(function(s){return '> '+String(s.name||'step')+' — '+String(s.state||s.status||'pending')+(s.durationMs!=null?' ('+fmtMs(s.durationMs)+')':'')});
      var con=$('#runConsole');
      lines.forEach(function(l){if(!seen[l]){seen[l]=1;if(Object.keys(seen).length===1)con.textContent='';var d=document.createElement('div');con.appendChild(d);scramble(d,l)}});
    }
  }
  function poll(){
    getAudit(id,true).then(function(a){
      if(!$('#runSteps'))return; /* user navigated away */
      render(a);
      var st=String(a.status||'').toLowerCase();
      if(st==='done'||st==='complete'||st==='completed'){toast('Audit complete — opening your report');setTimeout(function(){location.hash='#/dashboard/'+id},650);return}
      if(st==='error'||st==='failed'||resultOf(a).error){
        $('#app').innerHTML=errorShell('dashboard','Audit failed',String(resultOf(a).error||a.error||'The audit engine reported a failure for this URL.'),id);animateIn(document);return;
      }
      pollTimer=setTimeout(poll,1600);
    }).catch(function(e){
      if(!$('#runSteps'))return;
      $('#runStatus').textContent='Connection problem: '+e.message+' — retrying…';
      pollTimer=setTimeout(poll,3000);
    });
  }
  poll();
}

/* ---------- dashboard ---------- */
function viewDashboard(id){
  withAudit('dashboard','Dashboard Overview',id,function(a){
    var r=resultOf(a),list=findingsOf(a),c=sevCounts(list),shots=isObj(r.screenshots)?r.screenshots:{};
    var sorted=list.slice().sort(function(x,y){return['critical','high','medium','low','info'].indexOf(sevKey(x.severity))-['critical','high','medium','low','info'].indexOf(sevKey(y.severity))});
    var body='<div class="dash-top"><section class="card score-card reveal"><div>'+ringHTML(r.score,'big')
      +'<p class="muted small" style="text-align:center;margin:10px 0 0">'+esc(r.siteName||host(a.url))+'<br>'+esc(a.url||'')+'</p></div>'
      +'<div><span class="pill"><span class="dot"></span>'+(r.pagesCrawled!=null?esc(plural(r.pagesCrawled,'page'))+' crawled':'Audit complete')+'</span>'
      +'<h3 style="margin:16px 0 4px;font-size:22px">Category scores</h3>'+catBars(r.categoryScores)+'</div></section>'
      +'<section class="card reveal"><div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:16px"><h3 style="margin:0">Findings by severity</h3><a class="small" style="color:var(--accent-soft);font-weight:800" href="#/findings/'+esc(id)+'">View all →</a></div>'
      +'<div class="sev-grid">'+['critical','high','medium','low'].map(function(k){
        return '<a class="sev-card" href="#/findings/'+esc(id)+'"><span class="sev sev-'+k+'">● '+k+'</span><div class="n count" data-count="'+c[k]+'">'+c[k]+'</div><div class="bar"><i style="width:'+(list.length?Math.round(c[k]/list.length*100):0)+'%"></i></div></a>'}).join('')
      +'</div><p class="muted small" style="margin:15px 0 0">'+list.length+' total finding'+(list.length===1?'':'s')+' · highest severity first, everywhere in AuditDeck.</p></section></div>'
      +'<div class="grid" style="grid-template-columns:1.25fr .95fr;margin-top:18px" id="dashLower">'
      +'<section class="card reveal" style="padding:8px 8px 14px"><div style="display:flex;justify-content:space-between;padding:14px 14px 4px"><div><h3 style="margin:0">Recent findings</h3><span class="muted small">Highest priority first</span></div><a class="small" style="color:var(--accent-soft);font-weight:800" href="#/findings/'+esc(id)+'">View all findings →</a></div>'
      +(sorted.length?'<div class="table-wrap"><table><thead><tr><th>Severity</th><th>Finding</th><th>Category</th><th></th></tr></thead><tbody>'
        +sorted.slice(0,7).map(function(f){return '<tr class="rowlink" data-go="#/finding/'+esc(id)+'/'+esc(f.id)+'"><td>'+sevBadge(f.severity)+'</td><td><b>'+esc(f.title)+'</b>'+(f.evidence?'<div class="muted small" style="margin-top:3px">'+esc(String(f.evidence).slice(0,110))+'</div>':'')+'</td><td class="muted">'+esc(catLabel(f.category))+'</td><td>›</td></tr>'}).join('')
        +'</tbody></table></div>'
        :'<div class="empty"><h3>No findings returned</h3><p class="muted">The engine completed this audit without returning findings.</p></div>')
      +'</section>'
      +'<section class="card reveal"><div style="display:flex;justify-content:space-between;margin-bottom:16px"><div><h3 style="margin:0">Latest captures</h3><span class="muted small">Desktop &amp; mobile</span></div><a class="small" style="color:var(--accent-soft);font-weight:800" href="#/screenshots/'+esc(id)+'">Compare →</a></div>'
      +captureHTML(shots.desktop,'Desktop')
      +'<div style="margin-top:16px">'+captureHTML(shots.mobile,'Mobile',true)+'</div>'
      +'<p class="muted small" style="margin:14px 0 0">Captured live from '+esc(host(a.url))+' during this audit.</p></section></div>';
    $('#app').innerHTML=shell('dashboard',id,'Dashboard Overview',esc(a.url||'')+(a.date||a.createdAt?' · '+esc(fmtDate(a.date||a.createdAt)):''),exportActions(id),body);
    animateIn(document);animateRings(document);bindRows();
    if(window.innerWidth<1080){var d=$('#dashLower');if(d)d.style.gridTemplateColumns='1fr'}
  });
}
function bindRows(){$$('[data-go]').forEach(function(el){el.addEventListener('click',function(){location.hash=el.dataset.go})})}

/* ---------- findings ---------- */
function viewFindings(id){
  withAudit('findings','Findings',id,function(a){
    var list=findingsOf(a),c=sevCounts(list);
    var body='<div class="chips reveal" id="sevChips">'
      +['all','critical','high','medium','low'].map(function(k){
        return '<button class="chip'+(k==='all'?' active':'')+'" data-sev="'+k+'">'+(k==='all'?'All '+list.length:k[0].toUpperCase()+k.slice(1)+' '+c[k])+'</button>'}).join('')
      +'</div><div id="findList"></div>';
    $('#app').innerHTML=shell('findings',id,'Findings',esc(host(a.url))+' · '+plural(list.length,'finding')+', highest severity first',exportActions(id),body);
    function draw(filter){
      var rows=list.filter(function(f){return filter==='all'||sevKey(f.severity)===filter});
      $('#findList').innerHTML=rows.length?rows.map(function(f){
        return '<a class="find-row reveal" href="#/finding/'+esc(id)+'/'+esc(f.id)+'" style="padding:19px 20px">'+sevBadge(f.severity)
        +'<div style="min-width:0"><b style="font-size:17px">'+esc(f.title)+'</b><div class="muted small" style="margin-top:4px">'+esc(f.category?catLabel(f.category):'')+(arr(f.pages).length?' · '+arr(f.pages).length+' affected page'+(arr(f.pages).length===1?'':'s'):'')+'</div>'
        +(f.evidence?'<div class="muted small mono" style="margin-top:7px;word-break:break-word">“'+esc(String(f.evidence).slice(0,180))+'”</div>':'')
        +'</div><span style="margin-left:auto" class="muted">›</span></a>'}).join('')
        :'<div class="card empty reveal"><h3>Nothing at this severity</h3><p class="muted">No '+(filter==='all'?'':esc(filter)+' ')+'findings were returned for this audit.</p></div>';
      animateIn($('#findList'));
    }
    draw('all');animateIn(document);
    $$('#sevChips .chip').forEach(function(ch){ch.addEventListener('click',function(){
      $$('#sevChips .chip').forEach(function(x){x.classList.remove('active')});ch.classList.add('active');draw(ch.dataset.sev)})});
  });
}
function viewFinding(id,fid){
  withAudit('findings','Finding detail',id,function(a){
    var f=findingsOf(a).filter(function(x){return String(x.id)===String(fid)})[0];
    if(!f){$('#app').innerHTML=errorShell('findings','Finding not found','This finding is not part of the selected audit. It may belong to a newer run.',id);animateIn(document);return}
    var shots=isObj(resultOf(a).screenshots)?resultOf(a).screenshots:{};
    var body='<p class="reveal" style="margin:0 0 16px"><a href="#/findings/'+esc(id)+'" style="color:var(--accent-soft);font-weight:800">← All findings</a></p>'
      +'<div class="reveal" style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:14px">'+sevBadge(f.severity)
      +(f.category?'<span class="pill">'+esc(catLabel(f.category))+'</span>':'')+'<span class="pill mono">ID '+esc(f.id)+'</span></div>'
      +'<h2 class="reveal" style="font-size:clamp(28px,3.4vw,44px);letter-spacing:-.025em;line-height:1.12;margin:0 0 26px">'+esc(f.title)+'</h2>'
      +'<div class="grid" style="grid-template-columns:1.1fr .9fr" id="findGrid"><div>'
      +'<section class="card reveal"><h3 style="margin:0">Evidence — exact quote</h3>'
      +(f.evidence?'<blockquote class="quote">“'+esc(f.evidence)+'”</blockquote><button class="btn" id="copyEv">Copy evidence</button>'
        :'<p class="muted">No evidence quote was returned for this finding.</p>')+'</section>'
      +'<section class="card reveal" style="margin-top:18px"><h3 style="margin:0 0 10px">Why it matters</h3><p class="muted" style="line-height:1.7;margin:0">'+esc(f.why||'No explanation was returned for this finding.')+'</p></section>'
      +'<section class="card reveal" style="margin-top:18px"><h3 style="margin:0 0 10px">How to fix</h3><p class="muted" style="line-height:1.7;margin:0">'+esc(f.fix||'No fix guidance was returned for this finding.')+'</p>'
      +(f.fix?'<p style="margin:16px 0 0"><button class="btn" id="copyFix">Copy fix</button></p>':'')+'</section>'
      +'<section class="card reveal" style="margin-top:18px"><h3 style="margin:0 0 12px">Affected pages</h3>'
      +(arr(f.pages).length?arr(f.pages).map(function(p){return '<div class="find-row"><span class="muted">⬢</span><span class="mono small" style="word-break:break-all">'+esc(p)+'</span></div>'}).join('')
        :'<p class="muted" style="margin:0">No affected pages were listed for this finding.</p>')+'</section>'
      +'</div><div><section class="glass reveal" style="padding:20px"><h3 style="margin:0 0 14px">Capture evidence</h3>'
      +captureHTML(shots.desktop,'Desktop')
      +'<div style="margin-top:16px">'+captureHTML(shots.mobile,'Mobile',true)+'</div>'
      +'<p style="margin:16px 0 0"><a class="btn" href="#/screenshots/'+esc(id)+'">Open compare view →</a></p></section></div></div>';
    $('#app').innerHTML=shell('findings',id,'Finding detail',esc(host(a.url)),exportActions(id),body);
    animateIn(document);
    if(window.innerWidth<1080){var g=$('#findGrid');if(g)g.style.gridTemplateColumns='1fr'}
    function copyBtn(sel,text,label){var b=$(sel);if(b)b.addEventListener('click',function(){
      if(navigator.clipboard)navigator.clipboard.writeText(String(text||'')).then(function(){b.textContent='✓ Copied';toast(label+' copied')});
      else toast('Copy is not available in this browser');})}
    copyBtn('#copyEv',f.evidence,'Evidence');copyBtn('#copyFix',f.fix,'Fix');
  });
}

/* ---------- screenshots compare ---------- */
function viewScreenshots(id){
  withAudit('screenshots','Screenshots',id,function(a){
    var shots=isObj(resultOf(a).screenshots)?resultOf(a).screenshots:{};
    var body='<div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:14px;margin-bottom:20px" class="reveal">'
      +'<div class="seg glass" id="shotSeg"><button data-mode="desktop" class="active">Desktop</button><button data-mode="mobile">Mobile</button><button data-mode="both">Both</button></div>'
      +'<span class="pill"><span class="dot"></span>'+esc(host(a.url))+' · captured this audit</span></div>'
      +'<div id="shotStage"></div>'
      +'<p class="muted small" style="margin-top:16px">Drag the handle — or use ← → arrow keys — to wipe between the desktop and mobile captures of the same page.</p>';
    $('#app').innerHTML=shell('screenshots',id,'Screenshots — Compare','Desktop and mobile captures from the same live run',exportActions(id),body);
    function stage(mode){
      var el=$('#shotStage');
      if(mode==='desktop')el.innerHTML='<div class="reveal">'+captureHTML(shots.desktop,'Desktop')+'</div>';
      else if(mode==='mobile')el.innerHTML='<div class="reveal">'+captureHTML(shots.mobile,'Mobile',true)+'</div>';
      else if(!shots.desktop||!shots.mobile){
        el.innerHTML='<div class="grid g2"><div class="reveal"><h3>Desktop</h3>'+captureHTML(shots.desktop,'Desktop')+'</div>'
        +'<div class="reveal"><h3>Mobile</h3>'+captureHTML(shots.mobile,'Mobile',true)+'</div></div>'
        +'<p class="muted small">Compare wipe needs both captures; one was not returned, so they are shown side by side instead.</p>';
      }else{
        el.innerHTML='<div class="compare-stage reveal" id="cmp" tabindex="0" role="slider" aria-label="Compare desktop and mobile screenshots" aria-valuemin="0" aria-valuemax="100" aria-valuenow="52">'
        +'<img src="'+esc(shots.desktop)+'" alt="Desktop screenshot">'
        +'<div class="compare-top" id="cmpTop" style="width:52%"><img src="'+esc(shots.mobile)+'" alt="Mobile screenshot"></div>'
        +'<span class="compare-label" style="left:16px">MOBILE</span><span class="compare-label" style="right:16px">DESKTOP</span>'
        +'<div class="compare-line" id="cmpLine" style="left:52%"></div><div class="compare-handle" id="cmpHandle" style="left:52%">‹ ›</div></div>'
        +'<div class="grid g2" style="margin-top:18px"><div><h3>Desktop</h3>'+captureHTML(shots.desktop,'Desktop')+'</div>'
        +'<div><h3>Mobile</h3>'+captureHTML(shots.mobile,'Mobile',true)+'</div></div>';
        var cmp=$('#cmp'),pct=52;
        function set(p){pct=Math.max(2,Math.min(98,p));$('#cmpTop').style.width=pct+'%';$('#cmpLine').style.left=pct+'%';$('#cmpHandle').style.left=pct+'%';cmp.setAttribute('aria-valuenow',Math.round(pct))}
        function fromEvent(e){var r=cmp.getBoundingClientRect();set((e.clientX-r.left)/r.width*100)}
        var dragging=false;
        cmp.addEventListener('pointerdown',function(e){dragging=true;cmp.setPointerCapture(e.pointerId);fromEvent(e)});
        cmp.addEventListener('pointermove',function(e){if(dragging)fromEvent(e)});
        cmp.addEventListener('pointerup',function(){dragging=false});
        cmp.addEventListener('keydown',function(e){if(e.key==='ArrowLeft'){set(pct-4);e.preventDefault()}if(e.key==='ArrowRight'){set(pct+4);e.preventDefault()}});
        if(motionOK()&&window.gsap){var o={p:18};gsap.to(o,{p:52,duration:1.1,ease:'power3.out',onUpdate:function(){set(o.p)}})}
      }
      animateIn(el);
    }
    stage('desktop');animateIn(document);
    $$('#shotSeg button').forEach(function(b){b.addEventListener('click',function(){
      $$('#shotSeg button').forEach(function(x){x.classList.remove('active')});b.classList.add('active');stage(b.dataset.mode)})});
  });
}

/* ---------- performance ---------- */
function viewPerformance(id){
  withAudit('performance','Performance',id,function(a){
    var p=isObj(resultOf(a).performance)?resultOf(a).performance:{};
    var metrics=[['TTFB',p.ttfb,'Time to first byte'],['FCP',p.fcp,'First contentful paint'],['LCP',p.lcp,'Largest contentful paint'],['CLS',p.cls,'Cumulative layout shift']];
    var resources=arr(p.resources);
    var maxDur=Math.max.apply(null,resources.map(function(r){return num(r.durationMs!=null?r.durationMs:r.duration,0)}).concat([1]));
    var body='<div class="grid g4">'+metrics.map(function(m){
        var isCls=m[0]==='CLS',v=num(m[1]);
        return '<section class="card metric reveal"><span class="muted small" style="font-weight:800;letter-spacing:.1em">'+m[0]+'</span>'
        +'<div class="v">'+(v==null?'—':(isCls?v.toFixed(3):fmtMs(v)))+'</div><div class="muted small">'+m[2]+'</div></section>'}).join('')+'</div>'
      +'<div class="kv reveal" style="margin-top:18px">'
      +'<div><span class="muted small">Requests</span><b>'+(p.requests!=null?esc(p.requests):'—')+'</b></div>'
      +'<div><span class="muted small">Total transferred</span><b>'+(p.totalKb!=null?esc(Math.round(num(p.totalKb,0)))+' KB':'—')+'</b></div>'
      +'<div><span class="muted small">Resources listed</span><b>'+resources.length+'</b></div></div>'
      +'<section class="card reveal" style="margin-top:18px"><h3 style="margin:0 0 6px">Resource waterfall</h3>'
      +'<p class="muted small" style="margin:0 0 14px">Bar length is each resource duration relative to the slowest one in this audit.</p>'
      +(resources.length?resources.slice(0,40).map(function(r,i){
          var d=num(r.durationMs!=null?r.durationMs:r.duration,0),name=r.name||r.url||('Resource '+(i+1));
          return '<div class="water-row"><span class="mono" style="word-break:break-all">'+esc(String(name).slice(0,90))+'</span>'
          +'<span class="water-track"><span class="water-bar" style="left:0;width:'+Math.max(1,d/maxDur*100)+'%"></span></span>'
          +'<span class="mono" style="text-align:right">'+fmtMs(d)+'</span></div>'}).join('')
        :'<p class="muted">No resource timings were returned for this audit.</p>')
      +'</section>'
      +(resources.length?'<section class="card reveal" style="margin-top:18px;padding:8px"><div class="table-wrap"><table><thead><tr><th>Resource</th><th>Type</th><th>Size</th><th>Duration</th></tr></thead><tbody>'
        +resources.slice(0,60).map(function(r){return '<tr><td class="mono small" style="word-break:break-all">'+esc(r.name||r.url||'—')+'</td><td class="muted">'+esc(r.type||r.initiatorType||'—')+'</td><td>'+(r.sizeKb!=null?esc(Math.round(num(r.sizeKb,0)))+' KB':(r.size!=null?esc(Math.round(num(r.size,0)/1024))+' KB':'—'))+'</td><td class="mono">'+fmtMs(r.durationMs!=null?r.durationMs:r.duration)+'</td></tr>'}).join('')
        +'</tbody></table></div></section>':'');
    $('#app').innerHTML=shell('performance',id,'Performance',esc(host(a.url))+' · measured during this live run',exportActions(id),body);
    animateIn(document);
    if(motionOK()&&window.anime)anime({targets:'.water-bar',scaleX:[0,1],duration:850,delay:anime.stagger(45),easing:'easeOutCubic'});
  });
}

/* ---------- accessibility ---------- */
function viewAccessibility(id){
  withAudit('accessibility','Accessibility',id,function(a){
    var acc=isObj(resultOf(a).accessibility)?resultOf(a).accessibility:{};
    var v=arr(acc.violations);
    var body='<div class="banner reveal"><span style="font-size:22px">⚠</span><div><b>Automated checks only — not a WCAG certification.</b><br>'
      +'<span class="muted">These results come from automated axe rules run during the audit. Automated tools catch a real share of barriers, but full WCAG conformance also needs manual testing with assistive technology. Treat this as a fix list, not a compliance stamp.</span></div></div>'
      +'<div class="kv reveal" style="margin-bottom:18px"><div><span class="muted small">Violations found</span><b>'+v.length+'</b></div>'
      +'<div><span class="muted small">Pages crawled</span><b>'+(resultOf(a).pagesCrawled!=null?esc(resultOf(a).pagesCrawled):'—')+'</b></div>'
      +'<div><span class="muted small">Engine</span><b style="font-size:18px">'+esc(acc.engine||'axe (automated)')+'</b></div></div>'
      +(v.length?'<section class="card reveal" style="padding:8px"><div class="table-wrap"><table><thead><tr><th>Impact</th><th>Rule</th><th>What failed</th><th>Nodes</th><th>Help</th></tr></thead><tbody>'
        +v.map(function(x){
          var impact=String(x.impact||x.severity||'info').toLowerCase();
          var sev=impact==='critical'?'critical':impact==='serious'?'high':impact==='moderate'?'medium':'low';
          var nodes=arr(x.nodes).length||num(x.nodeCount)||num(x.count);
          return '<tr><td><span class="sev sev-'+sev+'">● '+esc(impact)+'</span></td>'
          +'<td class="mono small">'+esc(x.id||x.rule||'—')+'</td>'
          +'<td><b>'+esc(x.help||x.description||x.title||'Accessibility violation')+'</b>'
          +(x.description&&x.help?'<div class="muted small" style="margin-top:3px">'+esc(x.description)+'</div>':'')
          +(arr(x.nodes).length&&x.nodes[0]&&(x.nodes[0].html||x.nodes[0].target)?'<div class="muted small mono" style="margin-top:6px;word-break:break-all">'+esc(String(x.nodes[0].html||x.nodes[0].target).slice(0,160))+'</div>':'')
          +'</td><td>'+(nodes!=null?esc(nodes):'—')+'</td>'
          +'<td>'+(x.helpUrl?'<a href="'+esc(x.helpUrl)+'" target="_blank" rel="noopener" style="color:var(--accent-soft);font-weight:800">Rule guide ↗</a>':'—')+'</td></tr>'}).join('')
        +'</tbody></table></div></section>'
        :'<div class="card empty reveal"><h3>No automated violations returned</h3><p class="muted">The axe checks in this run returned no violations. That is a good sign — it is still not a WCAG certification.</p></div>');
    $('#app').innerHTML=shell('accessibility',id,'Accessibility',esc(host(a.url))+' · automated axe checks',exportActions(id),body);
    animateIn(document);
  });
}

/* ---------- claims ---------- */
function viewClaims(id){
  withAudit('claims','Claims mismatch',id,function(a){
    var claims=isObj(resultOf(a).claims)?resultOf(a).claims:{};
    var list=arr(claims.mismatches);
    function quoteOf(m,keys){for(var i=0;i<keys.length;i++){if(m[keys[i]])return m[keys[i]]}return null}
    var body=list.length?list.map(function(m,i){
      var qa=quoteOf(m,['claimA','claim','sourceA','a','promise','quoteA','left']);
      var qb=quoteOf(m,['claimB','contradiction','sourceB','b','reality','quoteB','right']);
      var pa=quoteOf(m,['claimPage','pageA','sourceAPage','urlA']);
      var pb=quoteOf(m,['contradictionPage','pageB','sourceBPage','urlB']);
      var title=m.title||m.topic||(m.type?String(m.type).replace(/[-_]+/g,' ').replace(/\bvs\b/g,'vs.').replace(/^\w/,function(c){return c.toUpperCase()}):('Mismatch '+(i+1)));
      return '<section style="margin-bottom:34px"><div class="reveal" style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:12px"><span class="pill">CLAIM '+(i+1)+' OF '+list.length+'</span>'
      +(m.severity?sevBadge(m.severity):'')+'</div>'
      +'<h2 class="reveal" style="font-size:clamp(26px,3vw,40px);letter-spacing:-.025em;margin:0 0 22px">'+esc(title)+'</h2>'
      +'<div class="claims-grid"><article class="card reveal claim-a"><span class="pill">A · SOURCE A — THE PROMISE</span>'
      +'<blockquote class="quote">“'+esc(qa||'No quote was returned for source A.')+'”</blockquote>'
      +(pa?'<p class="muted small mono" style="word-break:break-all">'+esc(pa)+'</p>':'')+'</article>'
      +'<div class="stamp reveal">⚠ MISMATCH</div>'
      +'<article class="card reveal claim-b"><span class="pill">B · SOURCE B — THE CONTRADICTION</span>'
      +'<blockquote class="quote">“'+esc(qb||'No quote was returned for source B.')+'”</blockquote>'
      +(pb?'<p class="muted small mono" style="word-break:break-all">'+esc(pb)+'</p>':'')+'</article></div>'
      +((m.why||m.explanation||m.fix)?'<div class="card reveal" style="margin-top:18px"><h3 style="margin:0 0 9px">What this means</h3><p class="muted" style="line-height:1.7;margin:0">'+esc(m.why||m.explanation||'')+'</p>'
        +(m.fix?'<p style="line-height:1.7;margin:12px 0 0"><b>Recommended action:</b> <span class="muted">'+esc(m.fix)+'</span></p>':'')+'</div>':'')
      +'</section>'}).join('')
      :'<div class="card empty reveal"><h3>No claim mismatches found</h3><p class="muted">AuditDeck compared the claims it could extract in this run and found no contradiction to stamp. If a page makes a promise this run did not crawl, re-run after it is linked from the homepage.</p><p style="margin-top:20px"><a class="btn btn-primary" href="#/dashboard/'+esc(id)+'">Back to dashboard</a></p></div>';
    $('#app').innerHTML=shell('claims',id,'Claims mismatch',esc(host(a.url))+' · promise vs. reality, both quotes shown',exportActions(id),body);
    animateIn(document);
    if(motionOK()&&window.gsap&&list.length){
      gsap.fromTo('.claim-a',{x:-46,opacity:0},{x:0,opacity:1,duration:.85,ease:'power3.out',clearProps:'transform'});
      gsap.fromTo('.claim-b',{x:46,opacity:0},{x:0,opacity:1,duration:.85,ease:'power3.out',clearProps:'transform'});
      gsap.fromTo('.stamp',{scale:1.55,opacity:0,rotate:4},{scale:1,opacity:1,rotate:-6,duration:.65,delay:.35,ease:'back.out(2.2)',clearProps:'transform'});
    }
  });
}

/* ---------- history ---------- */
function viewHistory(){
  $('#app').innerHTML=shell('history',null,'History','Every audit run on this AuditDeck, newest first','<a class="btn btn-primary" href="#/">＋ New audit</a>',
    '<div class="card"><div class="skeleton" style="height:150px"></div></div>');
  api('/api/history').then(function(list){
    list=arr(list);
    var body=list.length?'<section class="card reveal" style="padding:8px"><div class="table-wrap"><table><thead><tr><th>Site</th><th>Score</th><th>Critical</th><th>High</th><th>Medium</th><th>Low</th><th>Date</th><th></th></tr></thead><tbody>'
      +list.map(function(h){
        var c=isObj(h.severityCounts)?h.severityCounts:{};
        return '<tr class="rowlink" data-go="#/dashboard/'+esc(h.id)+'"><td><b>'+esc(h.siteName||host(h.url))+'</b><div class="muted small" style="word-break:break-all">'+esc(h.url||'')+'</div></td>'
        +'<td><b style="font-size:21px;color:var(--accent-soft)">'+(h.score!=null?esc(Math.round(num(h.score,0))):'—')+'</b><span class="muted small"> /100</span></td>'
        +'<td>'+(c.critical!=null?esc(c.critical):'—')+'</td><td>'+(c.high!=null?esc(c.high):'—')+'</td><td>'+(c.medium!=null?esc(c.medium):'—')+'</td><td>'+(c.low!=null?esc(c.low):'—')+'</td>'
        +'<td class="muted">'+esc(fmtDate(h.date||h.createdAt))+'</td><td>›</td></tr>'}).join('')
      +'</tbody></table></div></section>'
      :'<div class="card empty reveal"><h3>No audits yet</h3><p class="muted">Your audit history will appear here after the first run.</p><p style="margin-top:20px"><a class="btn btn-primary" href="#/">Run your first audit →</a></p></div>';
    $('#app').innerHTML=shell('history',null,'History','Every audit run on this AuditDeck, newest first','<a class="btn btn-primary" href="#/">＋ New audit</a>',body);
    animateIn(document);bindRows();
  }).catch(function(e){
    $('#app').innerHTML=shell('history',null,'History','','',
      '<div class="card error-box reveal"><h3>History unavailable</h3><p class="muted">'+esc(e.message)+'</p><p style="margin-top:20px"><a class="btn btn-primary" href="#/">Run an audit</a></p></div>');
    animateIn(document);
  });
}

/* ---------- settings ---------- */
function viewSettings(){
  var ac=ACCENTS[settings.accent]||ACCENTS.purple;
  var body='<div class="settings-grid"><div>'
    +'<section class="card reveal"><div style="display:flex;justify-content:space-between;align-items:center;gap:12px"><h3 style="margin:0;font-size:21px">Accent color</h3><span class="pill"><span class="dot"></span><span id="accentName">'+esc(ac.name)+'</span></span></div>'
    +'<p class="muted" style="line-height:1.6">Used for highlights, focus states, charts and primary actions. Applies instantly across the whole app and is saved on this device.</p>'
    +'<div class="accent-row" id="accentRow">'+Object.keys(ACCENTS).map(function(k){
      var a=ACCENTS[k];
      return '<button class="swatch'+(settings.accent===k?' sel':'')+'" data-accent="'+k+'" aria-label="'+a.name+' accent"><i style="background:linear-gradient(135deg,'+a.a+','+a.b+')">'+(settings.accent===k?'<span style="position:absolute;inset:0;display:grid;place-items:center;color:#fff;font-size:26px;font-style:normal">✓</span>':'')+'</i>'+a.name+'<br><span class="mono" style="font-size:10px">'+a.a+'</span></button>'}).join('')
    +'</div><p class="muted small">Applies to buttons, links, score ring, charts and glass glow.</p></section>'
    +'<section class="card reveal" style="margin-top:18px"><div style="display:flex;justify-content:space-between;align-items:center;gap:16px"><div><h3 style="margin:0">Interface animations</h3><p class="muted small" style="line-height:1.6;margin:7px 0 0">GSAP headline reveals, Anime.js count-ups and staggers, Motion micro-interactions. Your system reduced-motion setting is always respected.</p></div>'
    +'<label class="switch"><input type="checkbox" id="animToggle" '+(settings.animations?'checked':'')+'><i></i></label></div></section>'
    +'<section class="card reveal" style="margin-top:18px"><div style="display:flex;justify-content:space-between;align-items:center"><div><h3 style="margin:0">Glass blur</h3><p class="muted small" style="line-height:1.6;margin:7px 0 0">Controls the frosted-glass effect on panels and overlays. Higher values feel softer and more premium.</p></div>'
    +'<span class="pill"><span class="dot"></span><span id="blurVal">'+esc(settings.blur)+' px</span></span></div>'
    +'<input type="range" id="blurRange" min="0" max="40" step="1" value="'+esc(settings.blur)+'" aria-label="Glass blur in pixels">'
    +'<div style="display:flex;justify-content:space-between" class="muted small"><span>0</span><span>10</span><span>20</span><span>30</span><span>40</span></div></section>'
    +'<p style="margin-top:18px"><button class="btn" id="resetSettings">Reset to defaults</button></p></div>'
    +'<aside class="glass reveal" style="padding:22px"><div style="display:flex;justify-content:space-between;align-items:center"><span class="pill"><span class="dot"></span>LIVE PREVIEW</span><span class="muted small" id="previewMeta">Dark · '+esc(ac.name)+' · '+esc(settings.blur)+'px blur</span></div>'
    +'<div class="card" style="margin-top:18px"><span class="pill">WEBSITE AUDIT</span><div style="display:flex;justify-content:space-between;align-items:center;gap:14px;margin-top:14px"><div><h3 style="margin:0;font-size:23px">Your next report</h3><p class="muted small">Score ring, severity and charts in your accent</p></div>'+ringHTML(87)+'</div>'
    +catBars({performance:82,accessibility:91,seo:88,bestPractices:85})
    +'<div class="grid g3" style="margin-top:18px"><div class="sev-card"><span class="muted small">Critical</span><div class="n" style="font-size:28px">3</div></div>'
    +'<div class="sev-card"><span class="muted small">Warnings</span><div class="n" style="font-size:28px">12</div></div>'
    +'<div class="sev-card"><span class="muted small">Passed</span><div class="n" style="font-size:28px">233</div></div></div>'
    +'<p class="muted small">Preview numbers are illustrative layout only.</p>'
    +'<div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:8px"><span class="btn btn-primary">View full report →</span><span class="btn">⬇ Export PDF</span></div></div>'
    +'<p class="muted small" style="margin:16px 2px 0">Settings saved on this device · Built by <b style="color:#fff">Mashhood Ali</b></p></aside></div>';
  $('#app').innerHTML=shell('settings',null,'Appearance','Customize how AuditDeck looks and feels. Changes apply instantly.','',body);
  animateIn(document);animateRings(document);
  function meta(){var a=ACCENTS[settings.accent];$('#accentName').textContent=a.name;$('#previewMeta').textContent='Dark · '+a.name+' · '+settings.blur+'px blur';$('#blurVal').textContent=settings.blur+' px'}
  $$('#accentRow .swatch').forEach(function(b){b.addEventListener('click',function(){
    settings.accent=b.dataset.accent;applySettings();meta();micro(b);
    $$('#accentRow .swatch').forEach(function(x){x.classList.toggle('sel',x===b);var i=x.querySelector('i');i.innerHTML=x===b?'<span style="position:absolute;inset:0;display:grid;place-items:center;color:#fff;font-size:26px;font-style:normal">✓</span>':''});
    toast('Accent set to '+(ACCENTS[settings.accent].name)+' — applied everywhere');
  })});
  $('#blurRange').addEventListener('input',function(e){settings.blur=Number(e.target.value);applySettings();meta()});
  $('#animToggle').addEventListener('change',function(e){settings.animations=e.target.checked;applySettings();toast(settings.animations?'Animations on':'Animations off');if(settings.animations)animateIn(document)});
  $('#resetSettings').addEventListener('click',function(){settings={accent:'purple',blur:20,animations:true};applySettings();viewSettings();toast('Appearance reset to Violet · 20px blur · animations on')});
}

/* ---------- router ---------- */
function route(){
  stopPoll();
  if(window.ScrollTrigger&&window.ScrollTrigger.getAll)window.ScrollTrigger.getAll().forEach(function(t){t.kill()});
  var hash=location.hash.replace(/^#\/?/,'');
  var parts=hash.split('/').filter(Boolean).map(decodeURIComponent);
  window.scrollTo(0,0);
  if(!parts.length)return viewLanding();
  var page=parts[0],id=parts[1];
  if(page==='audit')return id?viewRunning(id):viewLanding();
  if(page==='dashboard')return viewDashboard(id);
  if(page==='findings')return viewFindings(id);
  if(page==='finding')return viewFinding(id,parts[2]);
  if(page==='screenshots')return viewScreenshots(id);
  if(page==='performance')return viewPerformance(id);
  if(page==='accessibility')return viewAccessibility(id);
  if(page==='claims')return viewClaims(id);
  if(page==='history')return viewHistory();
  if(page==='settings')return viewSettings();
  viewLanding();
}
window.addEventListener('hashchange',route);
route();
