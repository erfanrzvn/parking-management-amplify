// Real owner-console provisioning journey. All resources are owned by this run.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const req=require('node:module').createRequire(path.resolve('lambda/platform-worker.js'));
const cog=req('@aws-sdk/client-cognito-identity-provider'),cf=req('@aws-sdk/client-cloudformation'),amp=req('@aws-sdk/client-amplify'),d=req('@aws-sdk/lib-dynamodb');
const {DynamoDBClient}=req('@aws-sdk/client-dynamodb');
const config={region:'ca-central-1'},identity=new cog.CognitoIdentityProviderClient(config),cfn=new cf.CloudFormationClient(config),hosting=new amp.AmplifyClient(config),db=d.DynamoDBDocumentClient.from(new DynamoDBClient(config));
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright');
const x=JSON.parse(fs.readFileSync('build/platform-stack.json','utf8')),out='build/owner-workflow';fs.mkdirSync(out,{recursive:true});
const suffix=Date.now(),email=`ui-owner-${suffix}@example.com`,password='Ui9!'+crypto.randomBytes(18).toString('base64url');
const fixture={ownerEmail:email,slug:`ui-audit-${suffix}`,name:`Disposable UI building ${suffix}`},checks=[];let browser,created=false,failure;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function shot(page,name){await page.screenshot({path:`${out}/${name}.png`,fullPage:true,animations:'disabled'});const size=await page.evaluate(()=>({w:innerWidth,s:document.documentElement.scrollWidth}));assert(size.s<=size.w+1);checks.push(name);console.log('PASS '+name);}
async function row(){return(await db.send(new d.GetCommand({TableName:x.RegistryTable,Key:{id:fixture.id},ConsistentRead:true}))).Item;}
async function run(){try{
 await identity.send(new cog.AdminCreateUserCommand({UserPoolId:x.OwnerUserPoolId,Username:email,TemporaryPassword:password,MessageAction:'SUPPRESS',UserAttributes:[{Name:'email',Value:email}]}));created=true;
 await identity.send(new cog.AdminSetUserPasswordCommand({UserPoolId:x.OwnerUserPoolId,Username:email,Password:password,Permanent:true}));
 await identity.send(new cog.AdminAddUserToGroupCommand({UserPoolId:x.OwnerUserPoolId,Username:email,GroupName:'PLATFORM_ADMIN'}));
 browser=await chromium.launch({channel:'msedge',headless:true,args:['--no-proxy-server']});const page=await browser.newPage({viewport:{width:375,height:900}});page.setDefaultTimeout(45000);
 await page.goto(x.ConsoleUrl);await page.getByLabel('Email Address',{exact:true}).fill(email);await page.getByLabel('Password',{exact:true}).fill(password);await page.getByRole('button',{name:'Sign In',exact:false}).click();await page.getByRole('heading',{name:'Your buildings',exact:true}).waitFor();
 async function fill(slug){await page.getByLabel('Building name',{exact:true}).fill(fixture.name);await page.getByLabel('Address label',{exact:true}).fill(slug);await page.getByLabel('Building administrator email',{exact:true}).fill(`ui-building-${suffix}@example.com`);await page.getByLabel('Initial administrator password',{exact:true}).fill(password);}
 await fill(fixture.slug);
 const response=page.waitForResponse(r=>r.url().endsWith('/tenants')&&r.request().method()==='POST');await page.getByRole('button',{name:'Create building instance',exact:true}).click();const result=await(await response).json();assert(result.id,JSON.stringify(result));fixture.id=result.id;fs.writeFileSync(out+'/fixture.json',JSON.stringify(fixture));
 await page.getByRole('heading',{name:fixture.name,exact:true}).waitFor();assert.equal(await page.getByLabel('Initial administrator password',{exact:true}).inputValue(),'');await shot(page,'375-created');
 await page.setViewportSize({width:1440,height:900});await fill(fixture.slug);await page.getByRole('button',{name:'Create building instance',exact:true}).click();await page.getByRole('alert').waitFor();await shot(page,'1440-duplicate-rejected');
 let current;
 for(let i=0;i<40;i++){current=await row();console.log('Provisioning '+current.status+' '+current.stage);if(current.status==='READY')break;if(current.status==='ERROR')throw new Error(current.error);await sleep(15000);}
 assert.equal(current.status,'READY','Building did not finish provisioning');assert.equal(current.healthPasses,2,'Hosting must pass two consecutive checks');fixture.url=current.url;fixture.appId=current.appId;fixture.healthPasses=current.healthPasses;fs.writeFileSync(out+'/fixture.json',JSON.stringify(fixture));
 await identity.send(new cog.AdminSetUserPasswordCommand({UserPoolId:current.infrastructure.UserPoolId,Username:`ui-building-${suffix}@example.com`,Password:password,Permanent:true}));
 const link=page.getByRole('link',{name:'Open building website',exact:true});await link.waitFor();
 for(const width of [375,1440]){
  await page.setViewportSize({width,height:900});await shot(page,`${width}-ready-building`);
  const popupPromise=page.waitForEvent('popup');await link.click();const popup=await popupPromise;
  for(let attempt=0;attempt<3;attempt++){try{await popup.getByLabel('Resident Code').waitFor({timeout:60000});break;}catch(e){if(attempt===2)throw e;console.log('Waiting for new Amplify hostname');await popup.goto(current.url,{waitUntil:'domcontentloaded',timeout:60000}).catch(()=>{});}}
  await popup.setViewportSize({width,height:900});await shot(popup,`${width}-open-building`);
  await popup.getByRole('button',{name:'Staff Login',exact:false}).click();await popup.getByLabel('Email Address',{exact:true}).fill(`ui-building-${suffix}@example.com`);await popup.getByLabel('Password',{exact:true}).fill(password);await popup.getByRole('button',{name:'Sign In',exact:false}).click();
  await popup.getByRole('button',{name:'Entrance QR & Poster',exact:true}).click();
  assert.equal(await popup.getByLabel('Building / parking name').inputValue(),fixture.name);
  assert.equal(await popup.locator('.poster-link a').getAttribute('href'),current.url+'/?view=guest');await shot(popup,`${width}-tenant-qr`);
  await popup.getByRole('button',{name:'Sign Out',exact:true}).click();await popup.close();
 }
 await page.getByRole('button',{name:'Sign out',exact:true}).click();await page.getByLabel('Email Address',{exact:true}).waitFor();checks.push('owner-signout');
 }catch(error){failure=error.message;console.error('WORKFLOW FAILURE',error.message);if(browser)for(const context of browser.contexts())for(const page of context.pages())await page.screenshot({path:out+'/failure.png'}).catch(()=>{});throw error;
 }finally{
 if(browser)await browser.close();
 if(fixture.id){const current=await row();if(current.slug!==fixture.slug)throw new Error('Cleanup ownership mismatch');
 if(current.appId){const app=(await hosting.send(new amp.GetAppCommand({appId:current.appId}))).app;assert.equal(app.tags.parkingTenant,fixture.id);await hosting.send(new amp.DeleteAppCommand({appId:current.appId}));}
 await cfn.send(new cf.DeleteStackCommand({StackName:'parking-tenant-'+fixture.id}));
 for(let i=0;i<60;i++){try{await cfn.send(new cf.DescribeStacksCommand({StackName:'parking-tenant-'+fixture.id}));}catch(e){if(e.name==='ValidationError')break;throw e;}console.log('Cleaning disposable tenant');await sleep(10000);}
 let cursor;do{const page=await db.send(new d.QueryCommand({TableName:x.SharedDataTable,KeyConditionExpression:'pk = :pk',ExpressionAttributeValues:{':pk':'TENANT#'+fixture.id},ExclusiveStartKey:cursor}));for(const item of page.Items||[])await db.send(new d.DeleteCommand({TableName:x.SharedDataTable,Key:{pk:item.pk,sk:item.sk}}));cursor=page.LastEvaluatedKey;}while(cursor);
 for(const id of [fixture.id,'SLUG#'+fixture.slug])await db.send(new d.DeleteCommand({TableName:x.RegistryTable,Key:{id}}));
 }
 if(created)await identity.send(new cog.AdminDeleteUserCommand({UserPoolId:x.OwnerUserPoolId,Username:email}));
 fs.writeFileSync(out+'/report.json',JSON.stringify({checks,failure:failure||null,cleanupCompleted:true},null,2));
 }console.log('PASS owner workflow and cleanup');}
run().catch(e=>{console.error(e.name,e.message);process.exitCode=1;});
