const {test}=require('node:test');
const assert=require('node:assert/strict');
const {checkHosting}=require('../lambda/hosting-health');
const row={id:'t-01234567890123456789',appId:'dtest123',url:'https://production.dtest123.amplifyapp.com',infrastructure:{UserPoolId:'pool',ApiUrl:'https://api.example.test/graphql'}};
const html='<div id="root"></div><script src="/assets/app.js"></script><link href="/assets/app.css">';
const config={mode:'tenant',tenant:{id:row.id},outputs:{auth:{user_pool_id:'pool'},data:{url:row.infrastructure.ApiUrl}}};
function response(url){return new Response(url.endsWith('.json')?JSON.stringify(config):url.endsWith('.js')?'console.log("ready")':url.endsWith('.css')?'body{}':html,{headers:{'content-type':url.endsWith('.json')?'application/json':url.endsWith('.js')?'application/javascript':url.endsWith('.css')?'text/css':'text/html'}});}
test('readiness verifies tenant config, HTML, JavaScript and stylesheet',async()=>{
 const calls=[];assert.deepEqual(await checkHosting(row,async(url,options)=>{calls.push(url);assert.equal(options.redirect,'error');return response(url);}),{ok:true});assert.equal(calls.length,4);
});
test('a different origin is rejected before making a request',async()=>{
 let called=false;assert.equal((await checkHosting({...row,url:'https://example.com'},async()=>{called=true;})).ok,false);assert.equal(called,false);
});
test('timeouts, unavailable assets, SPA fallback and wrong tenant never become ready',async()=>{
 for(const request of [async()=>{throw new TypeError('fetch failed');},async url=>url.endsWith('.js')?new Response('missing',{status:404}):response(url),async url=>url.endsWith('.css')?new Response(html,{headers:{'content-type':'text/html'}}):response(url),async url=>url.endsWith('.json')?new Response(JSON.stringify({...config,tenant:{id:'another'}}),{headers:{'content-type':'application/json'}}):response(url)])assert.equal((await checkHosting(row,request)).ok,false);
});
test('successful deployment waits for two consecutive website checks',async()=>{
 const req=require('node:module').createRequire(require('node:path').resolve('lambda/platform-worker.js'));
 const d=req('@aws-sdk/lib-dynamodb'),amp=req('@aws-sdk/client-amplify');
 const originalDb=d.DynamoDBDocumentClient.prototype.send,originalAmp=amp.AmplifyClient.prototype.send,originalFetch=global.fetch;
 let stored={...row,status:'PROVISIONING',stage:'WAIT_HOSTING',attempt:1};
 d.DynamoDBDocumentClient.prototype.send=async command=>command.constructor.name==='GetCommand'?{Item:structuredClone(stored)}:(stored=command.input.Item,{});
 amp.AmplifyClient.prototype.send=async()=>({job:{summary:{status:'SUCCEED'}}});
 try{
  const {handler}=require('../lambda/platform-worker');
  await handler({tenantId:row.id});assert.equal(stored.stage,'VERIFY_WEBSITE');assert.equal(stored.status,'PROVISIONING');
  global.fetch=async()=>{throw new TypeError('offline');};await handler({tenantId:row.id});assert.equal(stored.status,'PROVISIONING');assert.equal(stored.healthPasses,0);
  global.fetch=async url=>response(url);await handler({tenantId:row.id});assert.equal(stored.healthPasses,1);assert.equal(stored.status,'PROVISIONING');
  await handler({tenantId:row.id});assert.equal(stored.status,'READY');assert.equal(stored.healthPasses,2);
 }finally{d.DynamoDBDocumentClient.prototype.send=originalDb;amp.AmplifyClient.prototype.send=originalAmp;global.fetch=originalFetch;}
});
