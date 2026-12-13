const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createRequire}=require('node:module');
const requireLambda=createRequire(require('node:path').resolve('lambda/database.js'));
const sdk=requireLambda('@aws-sdk/lib-dynamodb');
const {scopedClient}=require('../lambda/database');
const tables={RESIDENT:'residents',RESERVATION:'reservations',RATE_LIMIT:'limits'};
function client(id,send){return scopedClient({send},{tenantId:id,tableName:'shared',tables});}
test('identical resident IDs occupy different tenant partitions',async()=>{
 const records=new Map();const send=async c=>{const x=c.input,k=JSON.stringify(x.Key||{pk:x.Item.pk,sk:x.Item.sk});if(c instanceof sdk.PutCommand){records.set(k,x.Item);return {};}return {Item:records.get(k)};};
 const a=client('tenant-a',send),b=client('tenant-b',send);
 await a.send(new sdk.PutCommand({TableName:'residents',Item:{id:'same',name:'A'}}));
 await b.send(new sdk.PutCommand({TableName:'residents',Item:{id:'same',name:'B'}}));
 assert.deepEqual((await a.send(new sdk.GetCommand({TableName:'residents',Key:{id:'same'}}))).Item,{id:'same',name:'A'});
 assert.equal((await b.send(new sdk.GetCommand({TableName:'residents',Key:{id:'same'}}))).Item.name,'B');
 assert.equal(records.size,2);
});
test('lists become tenant-only Query and cursor cannot change the partition',async()=>{
 const a=client('tenant-a',async c=>{assert.equal(c.constructor.name,'QueryCommand');assert.equal(c.input.ExpressionAttributeValues[':tenantPk'],'TENANT#tenant-a');assert.equal(c.input.ExclusiveStartKey.pk,'TENANT#tenant-a');return {Items:[],LastEvaluatedKey:{pk:'TENANT#tenant-a',sk:'RESIDENT#"last"'}};});
 const r=await a.send(new sdk.ScanCommand({TableName:'residents',ExclusiveStartKey:{id:'cursor',pk:'TENANT#tenant-b'}}));assert.deepEqual(r.LastEvaluatedKey,{id:'last'});
});
test('foreign returned records and foreign cursors fail closed',async()=>{
 await assert.rejects(client('tenant-a',async()=>({Item:{pk:'TENANT#tenant-b',id:'foreign'}})).send(new sdk.GetCommand({TableName:'residents',Key:{id:'x'}})),/isolation/);
 await assert.rejects(client('tenant-a',async()=>({LastEvaluatedKey:{pk:'TENANT#tenant-b',sk:'RESIDENT#"x"'}})).send(new sdk.ScanCommand({TableName:'residents'})),/cursor/);
});
test('transaction locks and rate limits are scoped with resident writes',async()=>{
 const a=client('tenant-a',async c=>{for(const op of c.input.TransactItems){const x=Object.values(op)[0];assert.equal((x.Key||x.Item).pk,'TENANT#tenant-a');assert.equal(x.TableName,'shared');}return {};});
 await a.send(new sdk.TransactWriteCommand({TransactItems:[{ConditionCheck:{TableName:'reservations',Key:{id:'lock:reservations'}}},{Put:{TableName:'residents',Item:{id:'one'}}},{Update:{TableName:'limits',Key:{key:'rate'}}}]}));
});
test('unknown tables, reserved fields and unscoped operations are denied',async()=>{
 const a=client('tenant-a',()=>{throw new Error('must not reach AWS');});
 await assert.rejects(a.send(new sdk.GetCommand({TableName:'another',Key:{id:'x'}})),/Unknown/);
 await assert.rejects(a.send(new sdk.PutCommand({TableName:'residents',Item:{id:'x',pk:'TENANT#tenant-b'}})),/Reserved/);
 await assert.rejects(a.send(new sdk.QueryCommand({TableName:'shared'})),/Unsupported/);
 assert.throws(()=>client('',()=>{}),/configuration/);
});
