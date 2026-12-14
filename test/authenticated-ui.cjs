// Live authenticated UI audit. Creates only uniquely named disposable accounts.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const req=require('node:module').createRequire(path.resolve('lambda/platform-worker.js'));
const cog=req('@aws-sdk/client-cognito-identity-provider');
const identity=new cog.CognitoIdentityProviderClient({region:'ca-central-1'});
const d=req('@aws-sdk/lib-dynamodb'),ds=req('@aws-sdk/client-dynamodb');
const db=d.DynamoDBDocumentClient.from(new ds.DynamoDBClient({region:'ca-central-1'}));
const fixture={emails:[],ids:{Resident:[],Reservation:[],ParkingConfig:[]},registry:[]};
const base=process.env.UI_BUILDING_URL||'https://master.d1b6dmf1w1balm.amplifyapp.com/';
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const out='build/authenticated-ui';fs.mkdirSync(out,{recursive:true});
const suffix=Date.now(),password='Ui9!'+crypto.randomBytes(18).toString('base64url');
const accounts=[],checks=[],cleanupErrors=[];let browser;
async function account(pool,group){
 const email=`ui-audit-${group.toLowerCase()}-${suffix}@example.com`;
 await identity.send(new cog.AdminCreateUserCommand({UserPoolId:pool,Username:email,TemporaryPassword:password,MessageAction:'SUPPRESS',UserAttributes:[{Name:'email',Value:email}]}));
 accounts.push({pool,email});fs.writeFileSync(out+'/accounts.json',JSON.stringify(accounts));
 await identity.send(new cog.AdminSetUserPasswordCommand({UserPoolId:pool,Username:email,Password:password,Permanent:true}));
 await identity.send(new cog.AdminAddUserToGroupCommand({UserPoolId:pool,Username:email,GroupName:group}));return email;
}
async function shot(page,name){
 await page.evaluate(()=>document.fonts.ready);
 await page.evaluate(()=>Promise.all(document.getAnimations().filter(a=>a.effect?.getTiming().iterations!==Infinity).map(a=>a.finished.catch(()=>{}))));
 const modal=page.locator('.modal-content');
 if(await modal.count())assert(await modal.evaluate(e=>{const b=e.getBoundingClientRect();return b.top>=0&&b.bottom<=innerHeight+1;}),name+' modal outside viewport');
 const size=await page.evaluate(()=>({width:innerWidth,scroll:document.documentElement.scrollWidth}));
 assert(size.scroll<=size.width+1,`${name} horizontal overflow: ${JSON.stringify(size)}`);
 await page.screenshot({path:`${out}/${name}.png`,fullPage:!(await modal.count()),animations:'disabled'});checks.push(name);console.log('PASS '+name);
}
async function operation(page,field,action){
 const response=page.waitForResponse(r=>r.request().method()==='POST'&&r.request().postData()?.includes(field));
 await action();const data=await (await response).json();assert(!data.errors,JSON.stringify(data.errors));return data.data[field];
}
async function actions(page,width,context){
 const parkingName=`UI audit ${suffix} ${width}`,email=`ui-resident-${suffix}-${width}@example.com`,importEmail=`ui-import-${suffix}-${width}@example.com`;
 const address=`UI-AUDIT-${suffix}-${width}`;fixture.emails.push(email,importEmail);
 await page.getByRole('button',{name:'New Parking',exact:false}).click();
 await page.getByPlaceholder('e.g. Parking A, Tower 1, Building B').fill(parkingName);
 const parking=await operation(page,'createParkingConfig',()=>page.locator('.modal-content .btn-submit').click());fixture.ids.ParkingConfig.push(parking.id);
 await page.getByRole('button',{name:'Parkings (',exact:false}).click();
 const card=page.locator('.parking-card').filter({hasText:parkingName});await card.waitFor();
 await operation(page,'updateParkingConfig',()=>card.getByTitle('Increase spots').click());
 await operation(page,'updateParkingConfig',()=>card.getByTitle('Decrease spots').click());
 await shot(page,`${width}-parking-capacity-actions`);
 await page.getByRole('button',{name:'Residents (',exact:false}).click();
 await page.getByRole('button',{name:'Add Resident',exact:false}).click();
 for(const [placeholder,value] of [['resident@example.com',email],['John Doe','UI Audit Resident'],['+1234567890','+14165550123'],['Building A',address],['5','1'],['502','101'],['ABC-1234',`QA${width}`]])await page.getByPlaceholder(placeholder,{exact:true}).fill(value);
 const resident=await operation(page,'createResidentWithCognito',()=>page.locator('.modal-content .btn-submit').click());fixture.ids.Resident.push(resident.id);
 fixture.registry.push(`address:${JSON.stringify([address,'101'])}`,`code:${resident.householdId}`);
 const row=page.locator('.residents-table tbody tr').filter({hasText:email});await row.waitFor();
 await row.getByTitle('Edit resident').click();await page.getByPlaceholder('John Doe',{exact:true}).fill('UI Audit Updated');
 await operation(page,'updateResident',()=>page.locator('.modal-content .btn-submit').click());
 await row.getByText('UI Audit Updated',{exact:true}).waitFor();await shot(page,`${width}-resident-create-edit`);
 const download=page.waitForEvent('download');await page.getByRole('button',{name:'Export CSV',exact:false}).click();
 assert((await download).suggestedFilename().endsWith('.csv'));checks.push(`${width}-csv-export`);
 const fileChooser=page.waitForEvent('filechooser');await page.getByRole('button',{name:'Import CSV',exact:false}).click();
 const credentialsDownload=page.waitForEvent('download');
 const importResult=await operation(page,'importResidentsCSV',async()=>{await (await fileChooser).setFiles({name:'ui-import.csv',mimeType:'text/csv',buffer:Buffer.from(`email,name,building,floor,unitNumber,plate\n${importEmail},Imported UI Resident,${address},1,101,QI${width}`)});});
 assert.equal(importResult.created,1);assert.equal(importResult.credentials?.length,1,'CSV import must return downloadable credentials');
 assert.equal((await credentialsDownload).suggestedFilename(),'new-resident-credentials.csv');
 await page.locator('.residents-table tbody tr').filter({hasText:importEmail}).waitFor();
 await shot(page,`${width}-csv-import-household`);
 const guestContext=await browser.newContext({viewport:{width,height:900}});const guest=await guestContext.newPage();await guest.goto(base,{waitUntil:'domcontentloaded'});
 await guest.getByLabel('Resident Code').fill(resident.householdId);await guest.getByLabel('Unit Number').fill('101');
 await guest.getByLabel('License Plate').fill(`GQA${width}`);await guest.getByLabel('Mobile Number').fill('+14165550456');await guest.locator('#guestEmail').fill(`ui-guest-${suffix}@example.com`);
 const booking=await operation(guest,'createReservation',()=>guest.getByRole('button',{name:'Reserve Parking Spot'}).click());fixture.ids.Reservation.push(booking.id);
 await guest.getByText('Reservation Confirmed!').waitFor();await shot(guest,`${width}-guest-confirmation`);await guestContext.close();
 await page.getByRole('button',{name:'Active Reservations',exact:false}).click();await page.getByRole('button',{name:'Refresh',exact:false}).click();
 const bookingRow=page.locator('.reservations-table tbody tr').filter({hasText:`GQA${width}`});await bookingRow.waitFor();
 for(const option of ['plate','start','time-remaining'])await page.locator('.sort-select').selectOption(option);
 await bookingRow.getByTitle('View details').click();await shot(page,`${width}-booking-details`);await page.locator('.modal-close').click();
 await bookingRow.getByTitle('Add more time').click();await shot(page,`${width}-booking-extension-form`);
 await operation(page,'updateReservation',()=>page.locator('.modal-content .btn-submit').click());
 await roleActions(page,width,resident,email);
 await page.getByRole('button',{name:'Active Reservations',exact:false}).click();
 page.once('dialog',dialog=>dialog.accept());await operation(page,'cancelReservation',()=>bookingRow.getByTitle('Delete reservation').click());
 await page.getByRole('button',{name:'All Logs',exact:false}).click();await page.locator('.logs-table-container tr').filter({hasText:`GQA${width}`}).getByText('Cancelled',{exact:true}).waitFor();await shot(page,`${width}-cancelled-booking-log`);
 await page.getByRole('button',{name:'Residents (',exact:false}).click();
 for(const targetEmail of [email,importEmail]){const r=page.locator('.residents-table tbody tr').filter({hasText:targetEmail});page.once('dialog',dialog=>dialog.accept());await operation(page,'deleteResident',()=>r.getByTitle('Delete resident').click());await r.waitFor({state:'detached'});}
 await page.getByRole('button',{name:'Parkings (',exact:false}).click();page.once('dialog',dialog=>dialog.accept());await operation(page,'deleteParkingConfig',()=>card.getByTitle('Delete parking').click());
 checks.push(`${width}-create-edit-extend-cancel-delete`);
}
async function roleActions(page,width,resident,email){
 await identity.send(new cog.AdminSetUserPasswordCommand({UserPoolId:'ca-central-1_dBeo5yZXq',Username:email,Password:password,Permanent:true}));
 const rc=await browser.newContext({viewport:{width,height:900},permissions:['clipboard-read','clipboard-write']}),rp=await rc.newPage();
 await login(rp,base,email,true);await rp.locator('.code-text').waitFor();assert.equal(await rp.locator('.code-text').innerText(),resident.householdId);
 await rp.getByRole('button',{name:'Copy Code',exact:false}).click();assert.equal(await rp.evaluate(()=>navigator.clipboard.readText()),resident.householdId);
 await shot(rp,`${width}-resident-login-copy`);await rp.getByRole('button',{name:'Sign Out',exact:true}).click();await rc.close();
 const guard=`ui-guard-${suffix}-${width}@example.com`;fixture.emails.push(guard);
 await page.getByRole('button',{name:'Guard Accounts',exact:true}).click();
 await page.getByLabel('Name',{exact:true}).fill('UI test guard');await page.getByLabel('Username (email)').fill(guard);await page.getByLabel('Temporary password').fill(password);
 await operation(page,'createGuard',()=>page.getByRole('button',{name:'Create guard',exact:true}).click());
 const card=page.locator('.guard-accounts article').filter({hasText:guard});await card.waitFor();await shot(page,`${width}-guard-created`);
 await identity.send(new cog.AdminSetUserPasswordCommand({UserPoolId:'ca-central-1_dBeo5yZXq',Username:guard,Password:password,Permanent:true}));
 const gc=await browser.newContext({viewport:{width,height:900}}),gp=await gc.newPage();await login(gp,base,guard,true);
 await gp.getByRole('heading',{name:`GQA${width}`,exact:false}).waitFor();
 await gp.locator('#guard-plate').fill('NO-MATCH');await gp.getByText('No matching license plates found',{exact:false}).waitFor();
 await gp.locator('#guard-plate').fill(`GQA${width}`);await shot(gp,`${width}-guard-search-live-booking`);
 assert.equal(await gp.getByRole('button').count(),2);
 page.once('dialog',d=>d.accept());await operation(page,'setGuardEnabled',()=>card.getByRole('button',{name:'Disable access'}).click());
 await gp.getByRole('button',{name:'Refresh Now',exact:false}).click();await gp.getByRole('alert').waitFor();await shot(gp,`${width}-guard-revoked`);
 page.once('dialog',d=>d.accept());await operation(page,'setGuardEnabled',()=>card.getByRole('button',{name:'Enable access'}).click());
 await gp.getByRole('button',{name:'Sign Out',exact:true}).click();await gc.close();
 checks.push(`${width}-guard-create-disable-enable-readonly`);
}
async function login(page,url,email,staff){
 await page.goto(url,{waitUntil:'domcontentloaded'});
 if(staff)await page.getByRole('button',{name:'Staff Login'}).click();
 await page.getByLabel('Email Address',{exact:true}).fill(email);
 await page.getByLabel('Password',{exact:true}).fill(password);
 await page.getByRole('button',{name:'Sign In',exact:false}).click();
}
async function main(){
 try{
  const owner=await account('ca-central-1_RBniwNPK4','PLATFORM_ADMIN');
  const admin=await account('ca-central-1_dBeo5yZXq','ADMIN');
  browser=await chromium.launch({channel:'msedge',headless:true,args:['--no-proxy-server']});
  for(const width of [375,1440]){
   const context=await browser.newContext({viewport:{width,height:900}}),page=await context.newPage();page.setDefaultTimeout(45000);
   await login(page,'https://production.d331gytm950xfc.amplifyapp.com/',owner,false);
   await page.getByRole('heading',{name:'Your buildings',exact:true}).waitFor();
   await page.locator('.platform-buildings').waitFor();
   await shot(page,`${width}-owner-authenticated`);
   await page.getByRole('button',{name:'Create building instance',exact:true}).click();
   assert(await page.locator('#platform-name').evaluate(e=>!e.validity.valid));
   await page.getByRole('button',{name:'Sign out',exact:true}).click();
   await page.getByLabel('Email Address',{exact:true}).waitFor();checks.push(`${width}-owner-validation-signout`);
   await login(page,base,admin,true);
   await page.getByRole('button',{name:'Guard Accounts',exact:true}).waitFor();
   for(const [tab,name] of [['Active Reservations','reservations'],['All Logs','logs'],['Residents (','residents'],['Parkings (','parkings'],['Guard Accounts','guards']]){
    const target=page.getByRole('button',{name:tab,exact:false});
    if(await target.count())await target.click();else if(name!=='reservations')throw new Error('Missing tab '+tab);
    await shot(page,`${width}-admin-${name}`);
   }
   await page.getByRole('button',{name:'New Parking',exact:false}).click();
   await page.locator('.modal-content').waitFor();await shot(page,`${width}-parking-form`);
   await page.locator('.modal-content .btn-cancel').click();
   await page.getByRole('button',{name:'Residents (',exact:false}).click();
   await page.getByRole('button',{name:'Add Resident',exact:false}).click();
   await page.locator('.modal-content').waitFor();await shot(page,`${width}-resident-form`);
   await page.locator('.modal-content .btn-cancel').click();
   if(process.env.UI_MUTATIONS==='1')await actions(page,width,context);
   await page.getByRole('button',{name:'Entrance QR & Poster',exact:true}).click();
   await page.getByLabel('Building / parking name').fill('Guest Parking');
   const guestLink=page.locator('.poster-link a');assert.equal(await guestLink.getAttribute('href'),new URL('/?view=guest',base).href);
   await shot(page,`${width}-live-entrance-poster`);
   const posterDownload=page.waitForEvent('download');await page.getByRole('button',{name:'Download poster (SVG)',exact:true}).click();
   await (await posterDownload).saveAs(`${out}/${width}-entrance-poster.svg`);
   await page.emulateMedia({media:'print'});await page.pdf({path:`${out}/${width}-entrance-poster.pdf`,preferCSSPageSize:true,printBackground:true});await page.emulateMedia({media:'screen'});
   checks.push(`${width}-live-poster-svg-pdf`);
   await page.getByRole('button',{name:'Sign Out',exact:false}).click();
   checks.push(`${width}-admin-modal-cancel-signout`);await context.close();
  }
 }catch(error){
  console.error('AUDIT FAILURE',error.message);
  if(browser)for(const context of browser.contexts())for(const page of context.pages()){await page.screenshot({path:out+'/failure.png',fullPage:true}).catch(()=>{});}
  throw error;
 }finally{
  if(browser)await browser.close();
  fs.writeFileSync(out+'/data-fixtures.json',JSON.stringify(fixture,null,2));
  if(fixture.emails.length){
   for(const table of ['Resident','Reservation','ParkingConfig',...(fixture.registry.length?[process.env.UI_HOUSEHOLD_TABLE]:[]),'AuditLog']){
    let cursor;const keyNames=(await db.send(new ds.DescribeTableCommand({TableName:table}))).Table.KeySchema.map(k=>k.AttributeName);
    do{const result=await db.send(new d.ScanCommand({TableName:table,ExclusiveStartKey:cursor}));
     for(const row of result.Items||[]){
      const match=table==='Resident'?fixture.emails.includes(row.email):table===process.env.UI_HOUSEHOLD_TABLE?fixture.registry.includes(row.id):table==='AuditLog'?Object.values(fixture.ids).flat().includes(row.resourceId):fixture.ids[table]?.includes(row.id);
      if(match){if(table==='Resident')fixture.ids.Resident.push(row.id);await db.send(new d.DeleteCommand({TableName:table,Key:Object.fromEntries(keyNames.map(k=>[k,row[k]]))}));}
     }cursor=result.LastEvaluatedKey;
    }while(cursor);
   }
   for(const email of fixture.emails)accounts.push({pool:'ca-central-1_dBeo5yZXq',email});
  }
  for(const {pool,email} of accounts)try{await identity.send(new cog.AdminDeleteUserCommand({UserPoolId:pool,Username:email}));}catch(e){if(e.name!=='UserNotFoundException')cleanupErrors.push({email,error:e.name});}
  fs.writeFileSync(out+'/report.json',JSON.stringify({checks,cleanupErrors},null,2));
 }
 assert.equal(cleanupErrors.length,0);console.log(`PASS ${checks.length} live authenticated checks`);
}
main().catch(e=>{console.error(e.name,e.message);process.exitCode=1;});
