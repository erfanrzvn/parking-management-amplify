const d=require('@aws-sdk/lib-dynamodb');const {DynamoDBClient}=require('@aws-sdk/client-dynamodb');
const cf=require('@aws-sdk/client-cloudformation'),amp=require('@aws-sdk/client-amplify'),s3=require('@aws-sdk/client-s3'),cog=require('@aws-sdk/client-cognito-identity-provider'),sm=require('@aws-sdk/client-secrets-manager');
const {unzipSync,zipSync,strToU8}=require('fflate');
const {checkHosting}=require('./hosting-health');
const db=d.DynamoDBDocumentClient.from(new DynamoDBClient({}),{marshallOptions:{removeUndefinedValues:true}});
const cfn=new cf.CloudFormationClient({}),hosting=new amp.AmplifyClient({}),storage=new s3.S3Client({}),identity=new cog.CognitoIdentityProviderClient({}),secrets=new sm.SecretsManagerClient({});
const table=()=>process.env.PLATFORM_TABLE;
const call=(client,Command,input)=>client.send(new Command(input));
function runtime(row){const x=row.infrastructure;return {mode:'tenant',tenant:{id:row.id,name:row.name},outputs:{version:'1.3',auth:{aws_region:process.env.AWS_REGION,user_pool_id:x.UserPoolId,user_pool_client_id:x.UserPoolClientId,username_attributes:['email'],standard_required_attributes:['email'],user_verification_types:['email'],unauthenticated_identities_enabled:false},data:{aws_region:process.env.AWS_REGION,url:x.ApiUrl,api_key:x.ApiKey,default_authorization_type:'AMAZON_COGNITO_USER_POOLS',authorization_types:['API_KEY']}}};}
exports.handler=async event=>{
 if(!/^t-[a-f0-9]{20}$/.test(event.tenantId||''))throw new Error('Invalid tenant');
 let row=(await db.send(new d.GetCommand({TableName:table(),Key:{id:event.tenantId},ConsistentRead:true}))).Item;
 if(!row)throw new Error('Tenant not found');
 const result=()=>({tenantId:row.id,done:row.status==='READY'||row.status==='ERROR'});
 if(['READY','ERROR'].includes(row.status))return result();
 const save=async patch=>{row={...row,...patch,updatedAt:new Date().toISOString()};await db.send(new d.PutCommand({TableName:table(),Item:row,ConditionExpression:'attempt = :attempt',ExpressionAttributeValues:{':attempt':row.attempt}}));};
 const stackName=`parking-tenant-${row.id}`;
 try {
  if(row.stage==='CREATE_STACK'){
   const params={TenantId:row.id,TenantName:row.name,SharedDataTable:process.env.SHARED_DATA_TABLE,CodeBucket:process.env.RELEASE_BUCKET,CodeKey:process.env.RUNTIME_KEY,ApiKeyExpires:String(Math.floor(Date.now()/1000)+360*86400)};
   try{await call(cfn,cf.CreateStackCommand,{StackName:stackName,TemplateURL:`https://${process.env.RELEASE_BUCKET}.s3.${process.env.AWS_REGION}.amazonaws.com/${process.env.TENANT_TEMPLATE_KEY}`,RoleARN:process.env.PROVISIONING_ROLE_ARN,Parameters:Object.entries(params).map(([ParameterKey,ParameterValue])=>({ParameterKey,ParameterValue})),Capabilities:['CAPABILITY_NAMED_IAM'],Tags:[{Key:'parkingTenant',Value:row.id}],ClientRequestToken:`${row.id}-${row.attempt}`});}
   catch(e){if(e.name!=='AlreadyExistsException')throw e;}
   await save({status:'PROVISIONING',stage:'WAIT_STACK'});return result();
  }
  if(row.stage==='WAIT_STACK'){
   const stack=(await call(cfn,cf.DescribeStacksCommand,{StackName:stackName})).Stacks[0];
   if(['CREATE_COMPLETE','UPDATE_COMPLETE'].includes(stack.StackStatus)){await save({infrastructure:Object.fromEntries(stack.Outputs.map(x=>[x.OutputKey,x.OutputValue])),stage:'BOOTSTRAP_ADMIN'});}
   else if(/FAILED|ROLLBACK/.test(stack.StackStatus)){
    if(row.attempt>1&&['ROLLBACK_COMPLETE','CREATE_FAILED'].includes(stack.StackStatus)){await call(cfn,cf.DeleteStackCommand,{StackName:stackName,RoleARN:process.env.PROVISIONING_ROLE_ARN});await save({stage:'WAIT_DELETE'});}
    else throw new Error('Stack deployment failed');
   }
   return result();
  }
  if(row.stage==='WAIT_DELETE'){
   try{await call(cfn,cf.DescribeStacksCommand,{StackName:stackName});}
   catch(e){if(e.name!=='ValidationError')throw e;await save({stage:'CREATE_STACK'});}
   return result();
  }
  if(row.stage==='BOOTSTRAP_ADMIN'){
   const pool=row.infrastructure.UserPoolId;
   let user;
   try{user=await call(identity,cog.AdminGetUserCommand,{UserPoolId:pool,Username:row.adminEmail});}
   catch(e){if(e.name!=='UserNotFoundException')throw e;
    const password=(await call(secrets,sm.GetSecretValueCommand,{SecretId:row.secretName})).SecretString;
    user=(await call(identity,cog.AdminCreateUserCommand,{UserPoolId:pool,Username:row.adminEmail,TemporaryPassword:password,MessageAction:'SUPPRESS',UserAttributes:[{Name:'email',Value:row.adminEmail}]})).User;
   }
   await call(identity,cog.AdminAddUserToGroupCommand,{UserPoolId:pool,Username:user.Username,GroupName:'ADMIN'});
   try{await db.send(new d.PutCommand({TableName:process.env.SHARED_DATA_TABLE,Item:{pk:`TENANT#${row.id}`,sk:'PARKING_CONFIG#"main"',id:'main',name:row.name,totalSpots:row.totalSpots,createdAt:row.createdAt,updatedAt:new Date().toISOString()},ConditionExpression:'attribute_not_exists(pk)'}));}catch(e){if(e.name!=='ConditionalCheckFailedException')throw e;}
   try{await call(secrets,sm.DeleteSecretCommand,{SecretId:row.secretName,ForceDeleteWithoutRecovery:true});}catch(e){if(e.name!=='ResourceNotFoundException')throw e;}
   await save({stage:'CREATE_APP'});
   return result();
  }
  if(row.stage==='CREATE_APP'){
   let app,nextToken;
   do{const page=await call(hosting,amp.ListAppsCommand,{nextToken});app=page.apps.find(a=>a.tags?.parkingTenant===row.id);nextToken=page.nextToken;}while(!app&&nextToken);
   if(!app)app=(await call(hosting,amp.CreateAppCommand,{name:`parking-${row.slug}-${row.id.slice(-6)}`,platform:'WEB',tags:{parkingTenant:row.id},customRules:[{source:'/<*>',target:'/index.html',status:'404-200'}]})).app;
   await save({appId:app.appId,url:`https://production.${app.defaultDomain}`,stage:'DEPLOY_APP'});return result();
  }
  if(row.stage==='DEPLOY_APP'){
   try{await call(hosting,amp.GetBranchCommand,{appId:row.appId,branchName:'production'});}catch(e){if(e.name!=='NotFoundException')throw e;await call(hosting,amp.CreateBranchCommand,{appId:row.appId,branchName:'production',stage:'PRODUCTION',enableAutoBuild:false});}
   const deployment=await call(hosting,amp.CreateDeploymentCommand,{appId:row.appId,branchName:'production'});
   const object=await call(storage,s3.GetObjectCommand,{Bucket:process.env.RELEASE_BUCKET,Key:process.env.FRONTEND_KEY});
   const files=unzipSync(await object.Body.transformToByteArray());files['parking-config.json']=strToU8(JSON.stringify(runtime(row)));
   const uploaded=await fetch(deployment.zipUploadUrl,{method:'PUT',body:zipSync(files),signal:AbortSignal.timeout(60000)});
   if(!uploaded.ok)throw new Error('Frontend upload failed');
   await call(hosting,amp.StartDeploymentCommand,{appId:row.appId,branchName:'production',jobId:deployment.jobId});
   await save({stage:'WAIT_HOSTING',jobId:deployment.jobId});return result();
  }
  if(row.stage==='WAIT_HOSTING'){
   const job=(await call(hosting,amp.GetJobCommand,{appId:row.appId,branchName:'production',jobId:row.jobId})).job;
   if(job.summary.status==='SUCCEED')await save({stage:'VERIFY_WEBSITE',healthAttempts:0,healthPasses:0});
   else if(['FAILED','CANCELLED'].includes(job.summary.status)){await save({stage:'DEPLOY_APP'});throw new Error('Hosting deployment failed');}
   return result();
  }
  if(row.stage==='VERIFY_WEBSITE'){
   const health=await checkHosting(row);
   const healthAttempts=(row.healthAttempts||0)+1,healthPasses=health.ok?(row.healthPasses||0)+1:0;
   if(healthPasses>=2)await save({status:'READY',stage:'READY',readyAt:new Date().toISOString(),healthAttempts,healthPasses,healthMessage:null});
   else if(healthAttempts>=24)await save({status:'ERROR',healthAttempts,healthPasses,error:'The website is not reachable yet. Retry the website check in a few minutes; your building has been preserved.'});
   else await save({healthAttempts,healthPasses,healthMessage:health.ok?'Confirming website availability':health.reason});
   return result();
  }
  throw new Error('Unknown provisioning stage');
 }catch(e){console.error('Provisioning failed',row.id,row.stage,e.name);await save({status:'ERROR',error:`${e.name}: provisioning stopped at ${row.stage}. Retry after checking AWS configuration.`});return result();}
};
exports.runtime=runtime;
