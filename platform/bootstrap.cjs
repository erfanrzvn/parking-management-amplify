// Bootstrap only the designated owner; never resets an existing account.
const fs=require('node:fs');
const crypto=require('node:crypto');
const {createRequire}=require('node:module');
const req=createRequire(require('node:path').resolve('lambda/platform-worker.js'));
const cf=req('@aws-sdk/client-cloudformation'),cog=req('@aws-sdk/client-cognito-identity-provider'),amp=req('@aws-sdk/client-amplify');
const {unzipSync,zipSync,strToU8}=req('fflate');
const options={region:'ca-central-1'};
const cfn=new cf.CloudFormationClient(options),identity=new cog.CognitoIdentityProviderClient(options),hosting=new amp.AmplifyClient(options);
async function main(){
 const stack=(await cfn.send(new cf.DescribeStacksCommand({StackName:'parking-platform'}))).Stacks[0];
 if(!['CREATE_COMPLETE','UPDATE_COMPLETE'].includes(stack.StackStatus))throw new Error('Platform stack is not ready');
 const x=Object.fromEntries(stack.Outputs.map(o=>[o.OutputKey,o.OutputValue]));
 fs.mkdirSync('build',{recursive:true});fs.writeFileSync('build/platform-stack.json',JSON.stringify(x,null,2));
 const email='erfanrezvani@yahoo.com';let user;
 try{user=await identity.send(new cog.AdminGetUserCommand({UserPoolId:x.OwnerUserPoolId,Username:email}));}
 catch(e){if(e.name!=='UserNotFoundException')throw e;
  const password='P!a9'+crypto.randomBytes(18).toString('base64url');
  fs.writeFileSync('build/platform-owner-credentials.txt',`URL: ${x.ConsoleUrl}\nEmail: ${email}\nTemporary password: ${password}\nChange password at first sign-in.\n`,{mode:0o600,flag:'wx'});
  user=(await identity.send(new cog.AdminCreateUserCommand({UserPoolId:x.OwnerUserPoolId,Username:email,TemporaryPassword:password,MessageAction:'SUPPRESS',UserAttributes:[{Name:'email',Value:email}]}))).User;
 }
 await identity.send(new cog.AdminAddUserToGroupCommand({UserPoolId:x.OwnerUserPoolId,Username:user.Username,GroupName:'PLATFORM_ADMIN'}));
 const runtime={mode:'platform',platformApi:x.ControlApiUrl,outputs:{version:'1.3',auth:{aws_region:options.region,user_pool_id:x.OwnerUserPoolId,user_pool_client_id:x.OwnerClientId,username_attributes:['email'],standard_required_attributes:['email'],user_verification_types:['email'],unauthenticated_identities_enabled:false}}};
 const files=unzipSync(fs.readFileSync('build/release/frontend.zip'));files['parking-config.json']=strToU8(JSON.stringify(runtime));
 const deployment=await hosting.send(new amp.CreateDeploymentCommand({appId:x.ConsoleAppId,branchName:'production'}));
 const upload=await fetch(deployment.zipUploadUrl,{method:'PUT',body:zipSync(files),signal:AbortSignal.timeout(60000)});
 if(!upload.ok)throw new Error('Console upload failed');
 await hosting.send(new amp.StartDeploymentCommand({appId:x.ConsoleAppId,branchName:'production',jobId:deployment.jobId}));
 fs.writeFileSync('build/platform-deployment.json',JSON.stringify({appId:x.ConsoleAppId,jobId:deployment.jobId,url:x.ConsoleUrl}));
 console.log(JSON.stringify({ownerEmail:email,url:x.ConsoleUrl,jobId:deployment.jobId,credentialsFile:'build/platform-owner-credentials.txt'}));
}
main().catch(e=>{console.error(e.name,e.message);process.exitCode=1;});
