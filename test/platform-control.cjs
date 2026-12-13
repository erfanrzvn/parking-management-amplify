const {test}=require('node:test');
const assert=require('node:assert/strict');
const {validate,handler}=require('../lambda/platform-control');
const valid={name:'Building One',slug:'building-one',adminEmail:'admin@example.com',totalSpots:20,requestId:'00000000-0000-0000-0000-000000000001',temporaryPassword:'Example-Only-123!'};
test('browser preflight succeeds without granting anonymous API access',async()=>{
 assert.equal((await handler({requestContext:{http:{method:'OPTIONS'}},rawPath:'/tenants'})).statusCode,204);
 assert.equal((await handler({requestContext:{http:{method:'GET'}},rawPath:'/tenants'})).statusCode,403);
 const template=require('../platform/control-stack.json');
 assert.equal(template.Resources.PreflightRoute.Properties.AuthorizationType,'NONE');
 assert.equal(template.Resources.Route.Properties.AuthorizationType,'JWT');
});
test('creation validates input and never persists a password as tenant metadata',()=>{
 assert.deepEqual(validate(valid),{name:valid.name,slug:valid.slug,adminEmail:valid.adminEmail,totalSpots:20});
 for(const change of [{totalSpots:0},{totalSpots:1.5},{slug:'../x'},{adminEmail:'bad'},{temporaryPassword:'weak'},{requestId:'short'}])assert.throws(()=>validate({...valid,...change}));
});
test('anonymous, building admin and guard cannot reach central operations',async()=>{
 for(const groups of [undefined,['ADMIN'],['GUARD'],['RESIDENT']]) {
  const response=await handler({requestContext:{authorizer:{jwt:{claims:{sub:'test','cognito:groups':groups}}},http:{method:'POST'}},rawPath:'/tenants',body:JSON.stringify(valid)});
  assert.equal(response.statusCode,403);
 }
});
test('tenant deployment grants database access only to its fixed partition and never Scan',()=>{
 const template=require('../platform/tenant-stack.json');
 const policy=template.Resources.RuntimeRole.Properties.Policies[0].PolicyDocument.Statement[0];
 assert(!policy.Action.includes('dynamodb:Scan'));
 assert.deepEqual(policy.Condition,{'ForAllValues:StringEquals':{'dynamodb:LeadingKeys':[{'Fn::Sub':'TENANT#${TenantId}'}]}});
 assert.equal(Object.values(template.Resources).filter(x=>x.Type==='AWS::AppSync::Resolver').length,27);
});
