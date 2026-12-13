// Deletes only the two exact disposable deployments created by this test run.
// Requires a successful AWS-hosted API report; never touches the legacy app.
const fs=require('node:fs');
const req=require('node:module').createRequire(require('node:path').resolve('lambda/api.js'));
const cf=req('@aws-sdk/client-cloudformation'),amp=req('@aws-sdk/client-amplify'),cog=req('@aws-sdk/client-cognito-identity-provider'),s3=req('@aws-sdk/client-s3'),d=req('@aws-sdk/lib-dynamodb');
const {DynamoDBClient}=req('@aws-sdk/client-dynamodb');
const x=JSON.parse(fs.readFileSync('build/platform-stack.json','utf8')),f=JSON.parse(fs.readFileSync('build/platform-test-fixtures.json','utf8'));
const report=JSON.parse(fs.readFileSync('build/aws-qa-result.json','utf8'));
if(report.api?.failure||report.api?.cleanupErrors?.length||report.api?.coverage?.length!==27||!report.isolation?.passed)throw new Error('Successful full AWS QA report required before cleanup');
const allowed=new Set(['t-8f0070445bb2b4895948','t-f04102ed90ed5273c528']);
if(f.buildings.length!==2||f.buildings.some(b=>!allowed.has(b.id)||!b.name.startsWith('Disposable QA '))||!f.ownerEmail.startsWith('platform-test-'))throw new Error('Unexpected fixture manifest');
const config={region:'ca-central-1'},cfn=new cf.CloudFormationClient(config),hosting=new amp.AmplifyClient(config),identity=new cog.CognitoIdentityProviderClient(config),storage=new s3.S3Client(config),db=d.DynamoDBDocumentClient.from(new DynamoDBClient(config));
const call=(client,C,input)=>client.send(new C(input));
async function main(){
 if(process.argv[2]==='start'){
  for(const b of f.buildings){
   const row=(await db.send(new d.GetCommand({TableName:x.RegistryTable,Key:{id:b.id},ConsistentRead:true}))).Item;
   if(!row||row.slug!==b.slug||row.name!==b.name)throw new Error('Registry no longer matches test fixture');
   try{const app=(await call(hosting,amp.GetAppCommand,{appId:row.appId})).app;if(app.tags?.parkingTenant!==b.id)throw new Error('Hosting ownership mismatch');await call(hosting,amp.DeleteAppCommand,{appId:row.appId});}catch(e){if(e.name!=='NotFoundException')throw e;}
   await call(cfn,cf.DeleteStackCommand,{StackName:'parking-tenant-'+b.id});
   console.log('Deleting disposable customer',b.id);
  }
  await call(cfn,cf.DeleteStackCommand,{StackName:'parking-platform-disposable-qa'});
  console.log('Deleting disposable QA runner');return;
 }
 if(process.argv[2]!=='finish')throw new Error('Use start or finish');
 for(const name of [...f.buildings.map(b=>'parking-tenant-'+b.id),'parking-platform-disposable-qa']){
  try{const stack=(await call(cfn,cf.DescribeStacksCommand,{StackName:name})).Stacks[0];throw new Error(`${name}: ${stack.StackStatus}; wait for deletion`);}catch(e){if(e.name!=='ValidationError')throw e;}
 }
 for(const b of f.buildings){
  let cursor;
  do{const page=await db.send(new d.QueryCommand({TableName:x.SharedDataTable,KeyConditionExpression:'pk = :pk',ExpressionAttributeValues:{':pk':'TENANT#'+b.id},ExclusiveStartKey:cursor}));for(const row of page.Items||[])await db.send(new d.DeleteCommand({TableName:x.SharedDataTable,Key:{pk:row.pk,sk:row.sk}}));cursor=page.LastEvaluatedKey;}while(cursor);
  await db.send(new d.DeleteCommand({TableName:x.RegistryTable,Key:{id:b.id}}));
  try{await db.send(new d.DeleteCommand({TableName:x.RegistryTable,Key:{id:'SLUG#'+b.slug},ConditionExpression:'tenantId = :id',ExpressionAttributeValues:{':id':b.id}}));}catch(e){if(e.name!=='ConditionalCheckFailedException')throw e;}
 }
 try{await call(identity,cog.AdminDeleteUserCommand,{UserPoolId:x.OwnerUserPoolId,Username:f.ownerEmail});}catch(e){if(e.name!=='UserNotFoundException')throw e;}
 const Bucket='cdk-hnb659fds-assets-103103683543-ca-central-1',Key='parking-management/qa/2026-12-12/runner.zip';
 let KeyMarker,VersionIdMarker;
 do{const page=await call(storage,s3.ListObjectVersionsCommand,{Bucket,Prefix:Key,KeyMarker,VersionIdMarker});for(const item of [...page.Versions||[],...page.DeleteMarkers||[]].filter(v=>v.Key===Key))await call(storage,s3.DeleteObjectCommand,{Bucket,Key,VersionId:item.VersionId});KeyMarker=page.NextKeyMarker;VersionIdMarker=page.NextVersionIdMarker;}while(KeyMarker);
 await call(storage,s3.DeleteObjectCommand,{Bucket,Key});
 fs.writeFileSync('build/platform-cleanup-report.json',JSON.stringify({complete:true,removedTenantIds:[...allowed],qaRunnerRemoved:true,qaArchiveRemoved:true,testOwnerRemoved:true,completedAt:new Date().toISOString()}));
 console.log('PASS disposable sites, pools, APIs, tenant records, QA runner/archive and test owner removed');
}
main().catch(e=>{console.error(e.name,e.message);process.exitCode=1;});
