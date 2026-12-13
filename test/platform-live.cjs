const fs=require('node:fs'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const req=require('node:module').createRequire(require('node:path').resolve('lambda/platform-worker.js'));
const cog=req('@aws-sdk/client-cognito-identity-provider'),d=req('@aws-sdk/lib-dynamodb');
const {DynamoDBClient}=req('@aws-sdk/client-dynamodb');
const x=JSON.parse(fs.readFileSync('build/platform-stack.json','utf8'));
const region='ca-central-1',identity=new cog.CognitoIdentityProviderClient({region}),db=d.DynamoDBDocumentClient.from(new DynamoDBClient({region}));
process.env.AWS_REGION=region;
const fixturePath='build/platform-test-fixtures.json';
let f=fs.existsSync(fixturePath)?JSON.parse(fs.readFileSync(fixturePath,'utf8')):null;
const persist=()=>fs.writeFileSync(fixturePath,JSON.stringify(f,null,2),{mode:0o600});
const password=()=>`Aa9!${crypto.randomBytes(18).toString('base64url')}`;
async function auth(pool,client,email,pw){
 const {Amplify}=await import('aws-amplify');const a=await import('aws-amplify/auth');
 await a.signOut().catch(()=>{});Amplify.configure({Auth:{Cognito:{userPoolId:pool,userPoolClientId:client}}});
 let result=await a.signIn({username:email,password:pw});
 if(result.nextStep.signInStep==='CONFIRM_SIGN_IN_WITH_NEW_PASSWORD_REQUIRED')result=await a.confirmSignIn({challengeResponse:pw});
 assert(result.isSignedIn);const session=await a.fetchAuthSession();return {access:session.tokens.accessToken.toString(),id:session.tokens.idToken.toString()};
}
async function api(token,path,body){const r=await fetch(x.ControlApiUrl+path,{method:body?'POST':'GET',headers:{authorization:'Bearer '+token,'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});const value=await r.json();if(!r.ok)throw new Error(`${r.status}: ${value.message}`);return value;}
async function row(id){return (await db.send(new d.GetCommand({TableName:x.RegistryTable,Key:{id},ConsistentRead:true}))).Item;}
async function gql(r,query,variables={},token){const response=await fetch(r.infrastructure.ApiUrl,{method:'POST',headers:{'content-type':'application/json',...(token?{authorization:token}:{'x-api-key':r.infrastructure.ApiKey})},body:JSON.stringify({query,variables})});const value=await response.json();if(!response.ok||value.errors)throw new Error(value.errors?.map(e=>e.message).join(';')||String(response.status));return value.data;}
async function main(){
 const mode=process.argv[2];
 if(mode==='create'){
  if(!f){const suffix=Date.now();f={ownerEmail:`platform-test-${suffix}@example.com`,ownerPassword:password(),createdAt:new Date().toISOString(),buildings:['a','b'].map(label=>({label,name:`Disposable QA ${label.toUpperCase()}`,slug:`qa-${label}-${suffix}`,adminEmail:`tenant-qa-${suffix}@example.com`,temporaryPassword:password(),totalSpots:5,requestId:crypto.randomUUID()}))};persist();
   await identity.send(new cog.AdminCreateUserCommand({UserPoolId:x.OwnerUserPoolId,Username:f.ownerEmail,TemporaryPassword:f.ownerPassword,MessageAction:'SUPPRESS',UserAttributes:[{Name:'email',Value:f.ownerEmail}]}));
   await identity.send(new cog.AdminAddUserToGroupCommand({UserPoolId:x.OwnerUserPoolId,Username:f.ownerEmail,GroupName:'PLATFORM_ADMIN'}));
  }
  const token=await auth(x.OwnerUserPoolId,x.OwnerClientId,f.ownerEmail,f.ownerPassword);
  for(const b of f.buildings){const result=await api(token.access,'/tenants',b);b.id=result.id;persist();assert.equal((await api(token.access,'/tenants',b)).id,b.id);console.log(b.label,result.id,result.status);}
  await assert.rejects(api(token.access,'/tenants',{...f.buildings[0],name:'Changed idempotency request'}),/409/);
  console.log('PASS central owner Cognito login, creation, idempotency and conflict rejection');
 }else if(mode==='status'){
  for(const b of f.buildings){const r=await row(b.id);console.log(JSON.stringify({id:r.id,status:r.status,stage:r.stage,error:r.error,url:r.url}));if(r.status==='READY')fs.writeFileSync(`build/tenant-${b.label}.json`,JSON.stringify(require('../lambda/platform-worker').runtime(r)));}
 }else if(mode==='retry'){
  const token=await auth(x.OwnerUserPoolId,x.OwnerClientId,f.ownerEmail,f.ownerPassword);
  for(const b of f.buildings){const r=await row(b.id);if(r.status==='ERROR'){const result=await api(token.access,`/tenants/${b.id}/retry`,{});console.log(result.id,result.status);}}
 }else if(mode==='isolation'){
  const [a,b]=await Promise.all(f.buildings.map(v=>row(v.id)));assert.equal(a.status,'READY');assert.equal(b.status,'READY');assert.notEqual(a.appId,b.appId);assert.notEqual(a.infrastructure.UserPoolId,b.infrastructure.UserPoolId);
  const tokens=[];for(let i=0;i<2;i++){const r=[a,b][i],v=f.buildings[i];tokens.push(await auth(r.infrastructure.UserPoolId,r.infrastructure.UserPoolClientId,v.adminEmail,v.temporaryPassword));}
  await assert.rejects(gql(b,'{listResidents{items{id}}}',{},tokens[0].id),/authoriz/i);
  await assert.rejects(api(tokens[0].access,'/tenants'),/401|403/);
  const {scopedClient}=require('../lambda/database');
  const stores=[a,b].map(r=>scopedClient(db,{tenantId:r.id,tableName:x.SharedDataTable,tables:{RESIDENT:'Resident'}}));
  const fixtureId='qa-isolation-'+crypto.randomUUID();
  try{
   for(let i=0;i<2;i++)await stores[i].send(new d.PutCommand({TableName:'Resident',Item:{id:fixtureId,email:`isolated-${i}@example.com`,name:`Tenant ${i}`,building:'Test',floor:'1',unitNumber:'1',plate:'SAMEPLATE',residentCode:'SAME01',householdId:'SAME01',userId:'qa',createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()}}));
   for(let i=0;i<2;i++){const r=await gql([a,b][i],'query($id:ID!){getResident(id:$id){id name}}',{id:fixtureId},tokens[i].id);assert.equal(r.getResident.name,`Tenant ${i}`);}
   for(const r of [a,b]){const rows=await gql(r,'{listParkingConfigs{id totalSpots}}');assert.equal(rows.listParkingConfigs.length,1);assert.equal(rows.listParkingConfigs[0].totalSpots,5);const web=await fetch(r.url+'/parking-config.json');const config=await web.json();assert.equal(config.tenant.id,r.id);assert.equal(config.outputs.auth.user_pool_id,r.infrastructure.UserPoolId);}
  }finally{for(const store of stores)await store.send(new d.DeleteCommand({TableName:'Resident',Key:{id:fixtureId}}));}
  fs.writeFileSync('build/platform-isolation-report.json',JSON.stringify({passed:true,checkedAt:new Date().toISOString(),tenants:[a.id,b.id],checks:['independent Amplify and Cognito','foreign Cognito token denied','building admin denied central console','identical row ID isolated by live API','clean initial capacity','published runtime matches tenant']}));
  console.log('PASS live tenant isolation and published customer sites');
 }else throw new Error('Use create, status, retry or isolation');
}
exports.completion=main().catch(e=>{console.error(e.name,e.message,e.cause?.code,e.cause?.message);process.exitCode=1;throw e;});
