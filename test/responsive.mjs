// Isolated browser layout checks: real React pages with in-memory auth/data.
// Never creates AWS accounts or records. Set PLAYWRIGHT_MODULE to a local installation.
import { createServer } from 'vite';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const out = 'build/responsive';
fs.mkdirSync(out, { recursive: true });
const fixtures = `
const now = Date.now();
const resident = {id:'resident-1',userId:'user-1',name:'Alexandra Long Resident Name',email:'alexandra.long.resident@example.com',phone:'+14165550123',building:'North residential building',floor:'12',unitNumber:'1204',plate:'ABC-1234',householdId:'ABC123'};
const parking = {id:'parking-1',name:'North residential visitor parking',totalSpots:9,createdAt:new Date(now).toISOString(),updatedAt:new Date(now).toISOString()};
const reservation = {id:'reservation-1',residentId:resident.id,householdId:resident.householdId,guestPlate:'GUEST-123',guestEmail:'long.guest.email@example.com',guestMobile:'+14165550456',startTime:new Date(now-60000).toISOString(),endTime:new Date(now+7200000).toISOString(),createdAt:new Date(now).toISOString(),status:'ACTIVE'};
export const listParkingConfigs = async()=>[parking];
export const listResidents = async()=>[resident, {...resident,id:'resident-2',name:'Second household member'}];
export const listReservations = async()=>[reservation];
export const getResidentByUserId = async()=>resident;
export const createReservation = async()=>reservation;
export const createParkingConfig = async()=>parking;
export const deleteParkingConfig = async()=>parking;
export const updateResident = async()=>resident;
export const deleteResident = async()=>resident;
export const cancelReservation = async()=>reservation;
`;
const auth = `
const role = new URLSearchParams(location.search).get('role');
export const fetchAuthSession=async()=> role ? {tokens:{accessToken:{payload:{'cognito:groups':[role]}}}} : {};
export const fetchUserAttributes=async()=>{await new Promise(resolve=>setTimeout(resolve,150));return {email:'alexandra.long.resident@example.com',sub:'user-1'};};
export const signOut=async()=>{};
export const signIn=async()=>({nextStep:{signInStep:'CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED'}});
export const confirmSignIn=async()=>({isSignedIn:true});
`;
const server = await createServer({
  optimizeDeps:{include:['html5-qrcode','qrcode.react']},
  server: { host:'127.0.0.1',port:5174,strictPort:true },
  plugins:[{name:'isolated-layout-fixtures',enforce:'pre',
    resolveId(id){
      if(id==='/qr-test-decode') return '\0qr-test-decode';
      if(id.endsWith('/lib/graphql')) return '\0layout-data';
      if(id==='aws-amplify/auth') return '\0layout-auth';
      if(id==='aws-amplify/api') return '\0layout-api';
    },
    load(id){
      if(id==='\0qr-test-decode') return `import {Html5Qrcode} from 'html5-qrcode';export async function decode(data){const div=document.createElement('div');div.id='test-qr-reader';document.body.appendChild(div);const reader=new Html5Qrcode(div.id);try{return await reader.scanFile(new File([await(await fetch(data)).blob()],'qr.png',{type:'image/png'}),false);}finally{reader.clear();div.remove();}}`;
      if(id==='\0layout-data') return fixtures;
      if(id==='\0layout-auth') return auth;
      if(id==='\0layout-api') return fixtures + `
        let guards=[];
        export const generateClient=()=>({graphql:async({query,variables})=>{
          if(query.includes('GuardActiveBookings')) return {data:{listGuardReservations:{items:[{...reservation,host:resident}],nextToken:null}}};
          if(query.includes('CreateGuard')) { const g={username:'guard-1',email:variables.input.email,name:variables.input.name,enabled:true,status:'FORCE_CHANGE_PASSWORD'};guards.push(g);return {data:{createGuard:g}}; }
          if(query.includes('SetGuardEnabled')) {guards=guards.map(g=>({...g,enabled:variables.enabled}));return {data:{setGuardEnabled:guards[0]}};}
          if(query.includes('ListGuards')) return {data:{listGuards:guards}};
          return {data:{}};
        }});
      `;
    }
  }]
});
await server.listen();
const browser = await chromium.launch({channel:'msedge',headless:true});
const results=[];
try {
  for (const width of [320,375,390,430,768,1024,1440]) {
    const page=await browser.newPage({viewport:{width,height:900}});
    await page.route('**/*.amazonaws.com/**', route=>route.abort());
    const errors=[]; page.on('pageerror', e=>errors.push(e.message));
    async function check(name){
      await page.evaluate(()=>document.fonts.ready);
      const layout=await page.evaluate(()=>{
        const w=document.documentElement.clientWidth;
        const overflow=[...document.querySelectorAll('input,select,button,.form-section,.stat-card,.info-card,.modal-content,.time-picker-container,.reservations-table')].filter(e=>{
          const b=e.getBoundingClientRect();
          return b.width && !e.closest('.reservations-table-container,.residents-table-container,.logs-table-container') && (b.right>w+1 || b.left< -1);
        }).map(e=>({tag:e.tagName,class:e.className,id:e.id}));
        return {width:w,scrollWidth:document.documentElement.scrollWidth,overflow};
      });
      await page.screenshot({path:`${out}/${width}-${name}.png`,fullPage:true,animations:'disabled'});
      results.push({width,name,...layout});
      assert.ok(layout.scrollWidth<=width+1,`${width} ${name}: document overflow ${layout.scrollWidth}`);
      assert.deepEqual(layout.overflow,[],`${width} ${name}: clipped controls`);
      const toolbarHeights=await page.locator('.section-header .header-actions button').evaluateAll(elements=>elements.map(e=>e.getBoundingClientRect().height));
      for(const height of toolbarHeights) assert.ok(height>=44 && height<=80,`${width} ${name}: toolbar button height ${height}`);
      if(width<=768 && await page.locator('.form-row').count()){
        const columns=await page.locator('.form-row').first().evaluate(e=>getComputedStyle(e).gridTemplateColumns.split(' ').length);
        assert.equal(columns,1,`${name}: mobile form columns`);
      }
      assert.deepEqual(errors,[],`${name}: page errors`);
    }
    await page.goto('http://127.0.0.1:5174');
    await page.getByLabel('Resident Code').waitFor();
    if(width===375){
      await page.route('**/parking-config.json',route=>route.fulfill({status:503,body:'Not ready'}));
      await page.reload();await page.getByRole('button',{name:'Retry connection',exact:true}).waitFor();await check('configuration-retry');
      await page.unroute('**/parking-config.json');await page.getByRole('button',{name:'Retry connection',exact:true}).click();await page.getByLabel('Resident Code').waitFor();
    }
    await check('guest');
    await page.getByLabel('Resident Code').fill('AB');
    await page.getByText('Code must be exactly 6 characters').waitFor();
    await check('guest-validation');
    await page.getByLabel('Resident Code').fill('ABC123');
    await page.getByLabel('Unit Number').fill('1204');
    await page.getByLabel('License Plate').fill('GUEST-123');
    await page.getByLabel('Mobile Number').fill('+14165550456');
    await page.locator('#guestEmail').fill('guest@example.com');
    await page.getByRole('button',{name:'Reserve Parking Spot'}).click();
    await page.getByText('Reservation Confirmed!').waitFor();
    await check('guest-success');
    await page.goto('http://127.0.0.1:5174');
    await page.getByRole('button',{name:'Staff Login'}).click();
    await page.getByLabel('Email Address').waitFor();
    await check('login');
    if(width===375){
      await page.setViewportSize({width,height:480});
      const submit=page.getByRole('button',{name:'Sign In'});
      await submit.scrollIntoViewIfNeeded();
      assert.ok(await submit.evaluate(e=>{const b=e.getBoundingClientRect();return b.top>=0&&b.bottom<=innerHeight;}),'Login submit reachable with a short viewport');
      await check('login-short-viewport');
      await page.setViewportSize({width,height:900});
    }
    await page.getByLabel('Email Address').fill('resident@example.com');
    await page.getByLabel('Password',{exact:true}).fill('Temporary1!');
    await page.getByRole('button',{name:'Sign In'}).click();
    await page.getByLabel('Choose a new password').waitFor();
    await check('new-password');
    await page.goto('http://127.0.0.1:5174/?role=ADMIN');
    await page.locator('.reservations-table tbody tr').first().waitFor();
    await check('admin-reservations');
    await page.getByTitle('View details').first().click();
    await check('reservation-details');
    await page.locator('.modal-close').click();
    await page.getByTitle('Add more time').click();
    await check('extend-reservation');
    await page.locator('.modal-close').click();
    await page.getByRole('button',{name:'New Parking'}).click();
    await page.locator('.modal-content').waitFor();
    await check('parking-modal');
    await page.locator('.modal-close').click();
    for(const [tab,name] of [['All Logs','admin-logs'],['Residents (','admin-residents'],['Parkings (','admin-parkings']]){
      await page.getByRole('button',{name:tab,exact:false}).click();
      await check(name);
      if(name==='admin-residents'){
        await page.getByRole('button',{name:'Add Resident'}).click();
        await page.locator('.modal-content').waitFor();
        await check('resident-modal');
        await page.locator('.modal-actions .btn-submit').scrollIntoViewIfNeeded();
        const reachable=await page.locator('.modal-actions .btn-submit').evaluate(e=>{
          const b=e.getBoundingClientRect(); return b.top>=0 && b.bottom<=innerHeight;
        });
        assert.ok(reachable, 'Modal submit must be reachable by scrolling');
        await page.locator('.modal-close').click();
      }
    }
    await page.getByRole('button',{name:'Guard Accounts',exact:true}).click();
    await page.getByLabel('Username (email)').fill('guard@example.com');
    await page.getByLabel('Temporary password').fill('GuardTest1!');
    await page.getByRole('button',{name:'Create guard',exact:true}).click();
    await page.getByText('Guard account created for', {exact:false}).waitFor();
    await page.getByRole('button',{name:'Disable access'}).waitFor();
    await check('admin-guards');
    page.once('dialog',dialog=>dialog.accept());
    await page.getByRole('button',{name:'Disable access'}).click();
    await page.getByRole('button',{name:'Enable access'}).waitFor();
    await page.getByRole('button',{name:'Entrance QR & Poster',exact:true}).click();
    await page.getByLabel('Building / parking name').fill('North Building · Visitor Parking');
    await check('parking-poster');
    if(width===375||width===1440){
      const qr=await page.locator('.poster-preview svg svg').screenshot();
      const decoded=await page.evaluate(async data=>(await import('/qr-test-decode')).decode(data),'data:image/png;base64,'+qr.toString('base64'));
      assert.equal(decoded,'http://127.0.0.1:5174/?view=guest');
      const download=page.waitForEvent('download');await page.getByRole('button',{name:'Download poster (SVG)',exact:true}).click();
      await (await download).saveAs(`${out}/${width}-parking-poster.svg`);
      await page.emulateMedia({media:'print'});
      await page.pdf({path:`${out}/${width}-parking-poster.pdf`,preferCSSPageSize:true,printBackground:true});
      assert.equal((fs.readFileSync(`${out}/${width}-parking-poster.pdf`,'latin1').match(/\/Type \/Page\b/g)||[]).length,1,'Poster prints on one page');
      await page.emulateMedia({media:'screen'});
      await page.getByLabel('Building logo').setInputFiles({name:'invalid.svg',mimeType:'image/svg+xml',buffer:Buffer.from('<svg/>')});
      await page.getByRole('alert').filter({hasText:'Choose a PNG'}).waitFor();
      await page.getByLabel('Building logo').setInputFiles({name:'logo.png',mimeType:'image/png',buffer:qr});
      await page.getByRole('button',{name:'Remove logo',exact:true}).waitFor();
      await page.getByRole('button',{name:'Remove logo',exact:true}).click();
      await page.goto('http://127.0.0.1:5174/?role=ADMIN&view=guest');
      await page.getByLabel('Resident Code').waitFor();assert.equal(await page.getByRole('button',{name:'Entrance QR & Poster',exact:true}).count(),0);
    }
    await page.goto('http://127.0.0.1:5174/?role=GUARD');
    await page.getByRole('heading',{name:/GUEST-123/}).waitFor();
    await check('guard');
    assert.equal(await page.getByRole('button').count(),2);
    for (const text of await page.getByRole('button').allTextContents()) assert.match(text,/Refresh|Sign Out/);
    await page.getByLabel(/Search by License Plate/i).fill('NO-MATCH');
    await page.getByText('No matching license plates found').waitFor();
    await page.getByLabel(/Search by License Plate/i).fill('guest-123');
    await page.getByRole('heading',{name:/GUEST-123/}).waitFor();
    await page.goto('http://127.0.0.1:5174/?role=RESIDENT');
    await page.locator('.code-text').waitFor();
    await check('resident');
    const platformRows=[{id:'t-layout-test',name:'A long customer building name for layout checks',slug:'layout-building',adminEmail:'long.customer.administrator@example.com',totalSpots:20,status:'READY',stage:'READY',url:'https://example.test',createdAt:new Date().toISOString()}];
    await page.route('**/parking-config.json',route=>route.fulfill({json:{mode:'platform',platformApi:'https://platform.example.test',outputs:JSON.parse(fs.readFileSync('amplify_outputs.json','utf8'))}}));
    await page.route('https://platform.example.test/tenants',route=>{
      if(route.request().method()==='POST'){const input=route.request().postDataJSON();const row={...input,id:'t-created-layout',status:'QUEUED',stage:'CREATE_STACK',createdAt:new Date().toISOString()};platformRows.push(row);return route.fulfill({status:202,json:row});}
      return route.fulfill({json:{items:platformRows}});
    });
    await page.goto('http://127.0.0.1:5174/?role=PLATFORM_ADMIN');
    await page.getByRole('heading',{name:platformRows[0].name,exact:true}).waitFor();
    await check('platform-owner');
    await page.getByLabel('Building name',{exact:true}).fill('New layout building');
    await page.getByLabel('Address label',{exact:true}).fill('new-layout');
    await page.getByLabel('Building administrator email',{exact:true}).fill('layout@example.com');
    await page.getByLabel('Initial administrator password',{exact:true}).fill('LayoutOnly123!');
    await page.getByRole('button',{name:'Create building instance',exact:true}).click();
    await page.getByRole('heading',{name:'New layout building',exact:true}).waitFor();
    assert.equal(await page.getByLabel('Initial administrator password',{exact:true}).inputValue(),'');
    await check('platform-created');
    platformRows[0].status='ERROR';platformRows[0].error='Temporary provisioning failure';
    await page.route('https://platform.example.test/tenants/t-layout-test/retry',route=>{
      platformRows[0].status='QUEUED';platformRows[0].stage='CREATE_STACK';delete platformRows[0].error;
      return route.fulfill({json:platformRows[0]});
    });
    await page.reload();await page.getByRole('button',{name:'Retry provisioning',exact:true}).waitFor();
    await check('platform-retry-error-state');
    await page.getByRole('button',{name:'Retry provisioning',exact:true}).click();
    await page.getByRole('button',{name:'Retry provisioning',exact:true}).waitFor({state:'detached'});
    await check('platform-retry-queued');
    await page.close();
    console.log(`PASS ${width}px`);
  }
} finally {
  fs.writeFileSync(`${out}/report.json`,JSON.stringify(results,null,2));
  await browser.close(); await server.close();
}
console.log(`PASS ${results.length} responsive page/viewport checks`);

