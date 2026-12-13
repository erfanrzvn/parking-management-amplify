const d = require('@aws-sdk/lib-dynamodb');
const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const sf = require('@aws-sdk/client-sfn');
const app = require('@aws-sdk/client-appsync');
const db = d.DynamoDBDocumentClient.from(new DynamoDBClient({}));
const workflows = new sf.SFNClient({}), appsync = new app.AppSyncClient({});
exports.handler = async () => {
  let cursor;
  do {
    const page = await db.send(new d.ScanCommand({TableName:process.env.PLATFORM_TABLE,ExclusiveStartKey:cursor}));
    for (const row of page.Items || []) {
      if (row.recordType !== 'TENANT') continue;
      try {
        if (['QUEUED','PROVISIONING'].includes(row.status)) {
          const executionArn = process.env.WORKFLOW_ARN.replace(':stateMachine:', ':execution:') + `:${row.id}-${row.attempt}`;
          let state;
          try { state = (await workflows.send(new sf.DescribeExecutionCommand({executionArn}))).status; }
          catch (e) { if(e.name !== 'ExecutionDoesNotExist') throw e; state = 'MISSING'; }
          if (['FAILED','TIMED_OUT','ABORTED','MISSING'].includes(state) && Date.now()-Date.parse(row.updatedAt)>300000) {
            await db.send(new d.UpdateCommand({TableName:process.env.PLATFORM_TABLE,Key:{id:row.id},UpdateExpression:'SET #s = :error, #e = :message',ConditionExpression:'attempt = :attempt AND #s = :previous',ExpressionAttributeNames:{'#s':'status','#e':'error'},ExpressionAttributeValues:{':error':'ERROR',':message':'Provisioning interrupted. Retry to resume.',':attempt':row.attempt,':previous':row.status}}));
          }
        }
        if (row.status === 'READY' && (!row.keyRenewedAt || Date.now()-Date.parse(row.keyRenewedAt)>30*86400000)) {
          await appsync.send(new app.UpdateApiKeyCommand({apiId:row.infrastructure.ApiId,id:row.infrastructure.ApiKey,expires:Math.floor(Date.now()/1000)+360*86400}));
          await db.send(new d.UpdateCommand({TableName:process.env.PLATFORM_TABLE,Key:{id:row.id},UpdateExpression:'SET keyRenewedAt = :now',ExpressionAttributeValues:{':now':new Date().toISOString()}}));
        }
      } catch(e) { console.error('Tenant maintenance failed',row.id,e.name); }
    }
    cursor=page.LastEvaluatedKey;
  } while(cursor);
};
