import { chromium } from 'playwright-core';
import fs from 'node:fs';
const exe = process.env.HOME + '/.cache/ms-playwright/chromium-1259/chrome-linux64/chrome';
const base='http://localhost:4173';
const out=process.env.HOME+'/workspace/auditdeck/proof';
fs.mkdirSync(out,{recursive:true});
// get a done audit id
let hist=await (await fetch(base+'/api/history')).json();
let id=(hist.audits||hist)[0]?.id;
console.log('audit id',id);
const browser=await chromium.launch({executablePath:exe,args:['--no-sandbox']});
const page=await browser.newPage({viewport:{width:1440,height:900}});
const screens=[['landing','#/'],['dashboard',`#/dashboard/${id}`],['findings',`#/findings/${id}`],['screenshots',`#/screenshots/${id}`],['performance',`#/performance/${id}`],['accessibility',`#/accessibility/${id}`],['claims',`#/claims/${id}`],['history','#/history'],['settings','#/settings']];
for(const [name,hash] of screens){
  await page.goto(base+'/'+hash,{waitUntil:'networkidle',timeout:30000}).catch(e=>console.log(name,e.message));
  await page.waitForTimeout(1800);
  await page.screenshot({path:`${out}/${name}-desktop.png`});
  console.log(name,'done');
}
const mob=await browser.newPage({viewport:{width:390,height:844}});
await mob.goto(base+'/#/',{waitUntil:'networkidle'}).catch(()=>{});
await mob.waitForTimeout(1800);
await mob.screenshot({path:`${out}/landing-mobile.png`});
await mob.goto(base+`/#/dashboard/${id}`,{waitUntil:'networkidle'}).catch(()=>{});
await mob.waitForTimeout(1800);
await mob.screenshot({path:`${out}/dashboard-mobile.png`});
await browser.close();
console.log('ALL SHOTS DONE');
