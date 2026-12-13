const fs=require('node:fs'),assert=require('node:assert/strict');
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const x=JSON.parse(fs.readFileSync('build/platform-stack.json','utf8'));
const f=JSON.parse(fs.readFileSync('build/platform-test-fixtures.json','utf8'));
(async()=>{const browser=await chromium.launch({channel:'msedge',headless:true,args:['--no-proxy-server']});
 try{
  fs.mkdirSync('build/platform-ui',{recursive:true});
  const page=await browser.newPage({viewport:{width:1280,height:900}});page.setDefaultTimeout(45000);
  await page.goto(x.ConsoleUrl,{waitUntil:'domcontentloaded'});
  await page.getByLabel('Email Address',{exact:true}).fill(f.ownerEmail);
  await page.getByLabel('Password',{exact:true}).fill(f.ownerPassword);
  await page.getByRole('button',{name:'Sign In',exact:false}).click();
  await page.getByRole('heading',{name:'Your buildings',exact:true}).waitFor();
  await page.getByRole('heading',{name:f.buildings[0].name,exact:true}).waitFor();
  for(const width of [320,375,768,1280]){
   await page.setViewportSize({width,height:900});
   const dimensions=await page.evaluate(()=>({viewport:innerWidth,content:document.documentElement.scrollWidth}));
   assert(dimensions.content<=dimensions.viewport+1,JSON.stringify(dimensions));
   await page.screenshot({path:`build/platform-ui/owner-${width}.png`,fullPage:true});
  }
  await page.getByRole('button',{name:'Sign out',exact:true}).click();
  await page.getByLabel('Email Address',{exact:true}).waitFor();
  fs.writeFileSync('build/platform-ui/report.json',JSON.stringify({passed:true,widths:[320,375,768,1280],checks:['Cognito owner login','live building list','no horizontal overflow','sign out']}));
  console.log('PASS owner UI login, live list, 4 viewport widths and sign out');
 }finally{await browser.close();}
})().catch(e=>{console.error(e.name,e.message);process.exitCode=1;});
