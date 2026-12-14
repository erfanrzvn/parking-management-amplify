const { createHash } = require('node:crypto');
const ddb = require('@aws-sdk/lib-dynamodb');
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const sm = require('@aws-sdk/client-secrets-manager');
const sfn = require('@aws-sdk/client-sfn');
const db = ddb.DynamoDBDocumentClient.from(new DynamoDBClient({}), {marshallOptions:{removeUndefinedValues:true}});
const secrets = new sm.SecretsManagerClient({}), workflows = new sfn.SFNClient({});
const table = () => process.env.PLATFORM_TABLE;
const getTenant = async id => (await db.send(new ddb.GetCommand({TableName:table(),Key:{id},ConsistentRead:true}))).Item;
function validate(input) {
  const name=String(input.name||'').trim(),slug=String(input.slug||'').trim().toLowerCase(),adminEmail=String(input.adminEmail||'').trim().toLowerCase();
  if(!name||name.length>100)throw new Error('Building name is required (maximum 100 characters)');
  if(!/^[a-z][a-z0-9-]{2,39}$/.test(slug))throw new Error('Address must be 3-40 lowercase letters, digits or hyphens');
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail))throw new Error('A valid building administrator email is required');
  if(!Number.isInteger(input.totalSpots)||input.totalSpots<1||input.totalSpots>100000)throw new Error('Capacity must be between 1 and 100000');
  if(!/^[a-zA-Z0-9-]{16,64}$/.test(input.requestId||''))throw new Error('A stable request ID is required');
  const password=input.temporaryPassword;
  if(typeof password!=='string'||password.length<12||password.length>128||/\s/.test(password)||!/[A-Z]/.test(password)||!/[a-z]/.test(password)||!/[0-9]/.test(password)||! /[^a-zA-Z0-9]/.test(password))throw new Error('Initial password needs 12+ characters, upper/lower case, a number and a symbol');
  return {name,slug,adminEmail,totalSpots:input.totalSpots};
}
const clean = row => row && Object.fromEntries(Object.entries(row).filter(([k])=>!['fingerprint','secretName','infrastructure'].includes(k)));
async function start(row) {
  try {await workflows.send(new sfn.StartExecutionCommand({stateMachineArn:process.env.WORKFLOW_ARN,name:`${row.id}-${row.attempt}`,input:JSON.stringify({tenantId:row.id})}));}
  catch(e){if(e.name!=='ExecutionAlreadyExists')throw e;}
}
exports.handler = async event => {
  const claims=event.requestContext?.authorizer?.jwt?.claims;
  const raw=claims?.['cognito:groups'];
  const groups=Array.isArray(raw)?raw:String(raw||'').replace(/[\[\]"']/g,'').split(/[, ]+/);
  const response=(statusCode,body)=>({statusCode,headers:{'content-type':'application/json','cache-control':'no-store'},body:JSON.stringify(body)});
  if(event.requestContext?.http?.method==='OPTIONS')return {statusCode:204,body:''};
  if(!claims?.sub||!groups.includes('PLATFORM_ADMIN'))return response(403,{message:'Unauthorized'});
  try {
    const method=event.requestContext.http.method,path=event.rawPath;
    if(method==='GET'&&path==='/tenants') {
      let ExclusiveStartKey;const rows=[];
      do {const result=await db.send(new ddb.ScanCommand({TableName:table(),FilterExpression:'recordType = :type',ExpressionAttributeValues:{':type':'TENANT'},ExclusiveStartKey}));rows.push(...result.Items.map(clean));ExclusiveStartKey=result.LastEvaluatedKey;}while(ExclusiveStartKey);
      return response(200,{items:rows.sort((a,b)=>b.createdAt.localeCompare(a.createdAt))});
    }
    if(method==='POST'&&path==='/tenants') {
      const input=JSON.parse(event.body||'{}'),value=validate(input);
      const id='t-'+createHash('sha256').update(claims.sub+':'+input.requestId).digest('hex').slice(0,20);
      const fingerprint=createHash('sha256').update(JSON.stringify(value)).digest('hex');
      const existing=await getTenant(id);
      if(existing){if(existing.fingerprint!==fingerprint)return response(409,{message:'Request ID already belongs to a different building'});if(existing.status==='QUEUED')await start(existing);return response(200,clean(existing));}
      const secretName=`parking-platform/${id}/bootstrap`;
      try {await secrets.send(new sm.CreateSecretCommand({Name:secretName,SecretString:input.temporaryPassword,Tags:[{Key:'parkingTenant',Value:id}]}));}
      catch(e){if(e.name!=='ResourceExistsException')throw e;}
      const row={...value,id,fingerprint,secretName,recordType:'TENANT',status:'QUEUED',stage:'CREATE_STACK',attempt:1,createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};
      try {await db.send(new ddb.TransactWriteCommand({TransactItems:[{Put:{TableName:table(),Item:row,ConditionExpression:'attribute_not_exists(id)'}},{Put:{TableName:table(),Item:{id:`SLUG#${value.slug}`,tenantId:id},ConditionExpression:'attribute_not_exists(id)'}}]}));}
      catch(e){if(e.name==='TransactionCanceledException'){const winner=await getTenant(id);if(winner&&winner.fingerprint===fingerprint){await start(winner);return response(200,clean(winner));}if(!winner)await secrets.send(new sm.DeleteSecretCommand({SecretId:secretName,ForceDeleteWithoutRecovery:true}));return response(409,{message:'That building address is already reserved'});}throw e;}
      await start(row);return response(202,clean(row));
    }
    const match=path.match(/^\/tenants\/(t-[a-f0-9]{20})(\/retry)?$/);
    if(match){const row=await getTenant(match[1]);if(!row)return response(404,{message:'Building not found'});
      if(method==='GET'&&!match[2])return response(200,clean(row));
      if(method==='POST'&&match[2]){
        if(row.status!=='ERROR')return response(409,{message:'Only failed provisioning can be retried'});
        const next={...row,status:'QUEUED',attempt:row.attempt+1,error:null,healthAttempts:0,healthPasses:0,healthMessage:null,updatedAt:new Date().toISOString()};
        await db.send(new ddb.PutCommand({TableName:table(),Item:next,ConditionExpression:'#status = :error AND attempt = :attempt',ExpressionAttributeNames:{'#status':'status'},ExpressionAttributeValues:{':error':'ERROR',':attempt':row.attempt}}));
        await start(next);return response(202,clean(next));
      }
    }
    return response(404,{message:'Not found'});
  }catch(e){console.error('Platform request failed',e.name);return response(e instanceof SyntaxError?400:400,{message:e.name==='Error'?e.message:'Request could not be completed. Retry with the same request ID.'});}
};
exports.validate=validate;
