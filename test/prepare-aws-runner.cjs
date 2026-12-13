// Builds a disposable, tightly scoped AWS-hosted integration runner when the
// developer workstation cannot connect directly to newly created API endpoints.
const fs=require('node:fs'),path=require('node:path');
const esbuild=require('esbuild');
const root=path.resolve('build/aws-qa');fs.mkdirSync(path.join(root,'test'),{recursive:true});
const stack=JSON.parse(fs.readFileSync('build/platform-stack.json','utf8'));
const fixtures=JSON.parse(fs.readFileSync('build/platform-test-fixtures.json','utf8'));
const tenant=JSON.parse(fs.readFileSync('build/tenant-a.json','utf8'));
(async()=>{
 for(const [entry,name] of [['test/live-api.cjs','live-api.cjs'],['test/platform-live.cjs','platform-live.cjs']])await esbuild.build({entryPoints:[entry],outfile:path.join(root,'test',name),bundle:true,platform:'node',target:'node22',format:'cjs',logLevel:'warning'});
 fs.copyFileSync('schema.graphql',path.join(root,'schema.graphql'));
 fs.mkdirSync(path.join(root,'fixtures'),{recursive:true});
 for(const name of ['platform-stack.json','platform-test-fixtures.json','tenant-a.json'])fs.copyFileSync('build/'+name,path.join(root,'fixtures',name));
 fs.writeFileSync(path.join(root,'handler.js'),`
 const fs=require('node:fs');
 exports.handler=async()=>{
  fs.mkdirSync('/tmp/build',{recursive:true});process.chdir('/tmp');
  for(const name of fs.readdirSync('/var/task/fixtures'))fs.copyFileSync('/var/task/fixtures/'+name,'/tmp/build/'+name);
  process.env.TEST_OUTPUT_DIRECTORY='/tmp/build';process.env.TEST_TENANT_CONFIG='/tmp/build/tenant-a.json';process.env.HOUSEHOLD_TABLE='HouseholdRegistry';
  process.argv=['node','platform-live','isolation'];await require('./test/platform-live.cjs').completion;
  process.argv=['node','live-api','--write-fixtures'];const report=await require('./test/live-api.cjs').completion;
  return {isolation:JSON.parse(fs.readFileSync('/tmp/build/platform-isolation-report.json','utf8')),api:report};
 };`);
 const arn=(service,value)=>`arn:aws:${service}:ca-central-1:103103683543:${value}`;
 const allow=(Action,Resource,Condition)=>({Effect:'Allow',Action,Resource,...(Condition?{Condition}:{})});
 const template={AWSTemplateFormatVersion:'2010-09-09',Parameters:{CodeBucket:{Type:'String'},CodeKey:{Type:'String'}},Resources:{Role:{Type:'AWS::IAM::Role',Properties:{AssumeRolePolicyDocument:{Version:'2012-10-17',Statement:[{Effect:'Allow',Principal:{Service:'lambda.amazonaws.com'},Action:'sts:AssumeRole'}]},ManagedPolicyArns:['arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole'],Policies:[{PolicyName:'DisposableFixturesOnly',PolicyDocument:{Version:'2012-10-17',Statement:[
 allow(['dynamodb:GetItem','dynamodb:PutItem','dynamodb:DeleteItem','dynamodb:Query'],arn('dynamodb',`table/${stack.SharedDataTable}`),{'ForAllValues:StringEquals':{'dynamodb:LeadingKeys':fixtures.buildings.map(b=>'TENANT#'+b.id)}}),
 allow('dynamodb:GetItem',arn('dynamodb',`table/${stack.RegistryTable}`),{'ForAllValues:StringEquals':{'dynamodb:LeadingKeys':fixtures.buildings.map(b=>b.id)}}),
 allow(['cognito-idp:AdminGetUser','cognito-idp:AdminCreateUser','cognito-idp:AdminAddUserToGroup','cognito-idp:AdminSetUserPassword','cognito-idp:AdminDeleteUser','cognito-idp:AdminListGroupsForUser'],arn('cognito-idp',`userpool/${tenant.outputs.auth.user_pool_id}`))
 ]}}]}},Runner:{Type:'AWS::Lambda::Function',Properties:{FunctionName:'parking-platform-disposable-qa',Runtime:'nodejs22.x',Handler:'handler.handler',Role:{'Fn::GetAtt':['Role','Arn']},Timeout:600,MemorySize:1024,Code:{S3Bucket:{Ref:'CodeBucket'},S3Key:{Ref:'CodeKey'}},Environment:{Variables:{SHARED_DATA_TABLE:stack.SharedDataTable}}}}}};
 fs.writeFileSync('build/aws-qa-stack.json',JSON.stringify(template,null,2));
 console.log('Prepared disposable runner restricted to the two test partitions and test customer pool.');
})().catch(e=>{console.error(e.message);process.exitCode=1;});
