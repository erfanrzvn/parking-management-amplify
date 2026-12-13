const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const sdk = require('@aws-sdk/lib-dynamodb');
// A tenant's identity is deployment configuration, never a request parameter.
// IAM also limits this function to the matching DynamoDB leading partition key.
function scopedClient(base, { tenantId, tableName, tables }) {
  if (!/^[a-z0-9-]{3,64}$/.test(tenantId || '') || !tableName) throw new Error('Invalid tenant database configuration');
  const pk = `TENANT#${tenantId}`;
  const kindFor = name => {
    const kind = Object.keys(tables).find(k => tables[k] === name);
    if (!kind) throw new Error('Unknown logical table');
    return kind;
  };
  const physicalKey = (kind, key) => {
    const value = kind === 'RATE_LIMIT' ? key?.key : key?.id;
    if (typeof value !== 'string' || !value) throw new Error('Invalid item key');
    return { pk, sk: `${kind}#${JSON.stringify(value)}` };
  };
  const unpack = item => {
    if (!item) return item;
    if (item.pk !== pk) throw new Error('Tenant isolation violation');
    const { pk: ignoredPk, sk: ignoredSk, ...value } = item;
    return value;
  };
  function mapInput(input) {
    const kind = kindFor(input.TableName), mapped = { ...input, TableName: tableName };
    if (input.Key) mapped.Key = physicalKey(kind, input.Key);
    if (input.Item) {
      if ('pk' in input.Item || 'sk' in input.Item) throw new Error('Reserved storage attributes');
      mapped.Item = { ...input.Item, ...physicalKey(kind, input.Item) };
    }
    return mapped;
  }
  return { async send(command) {
    const name = command.constructor.name, input = command.input;
    if (name === 'ScanCommand') {
      const kind = kindFor(input.TableName);
      if (input.IndexName || input.Segment !== undefined) throw new Error('Unsupported tenant query');
      const { TableName, ExclusiveStartKey, ...rest } = input;
      const result = await base.send(new sdk.QueryCommand({ ...rest, TableName: tableName,
        KeyConditionExpression: '#tenantPk = :tenantPk AND begins_with(#tenantSk, :tenantPrefix)',
        ExpressionAttributeNames: { ...input.ExpressionAttributeNames, '#tenantPk': 'pk', '#tenantSk': 'sk' },
        ExpressionAttributeValues: { ...input.ExpressionAttributeValues, ':tenantPk': pk, ':tenantPrefix': `${kind}#` },
        ...(ExclusiveStartKey ? { ExclusiveStartKey: physicalKey(kind, ExclusiveStartKey) } : {}) }));
      let cursor;
      if (result.LastEvaluatedKey) {
        if (result.LastEvaluatedKey.pk !== pk || !result.LastEvaluatedKey.sk.startsWith(`${kind}#`)) throw new Error('Invalid database cursor');
        cursor = { [kind === 'RATE_LIMIT' ? 'key' : 'id']: JSON.parse(result.LastEvaluatedKey.sk.slice(kind.length + 1)) };
      }
      return { ...result, Items: result.Items?.map(unpack), LastEvaluatedKey: cursor };
    }
    if (name === 'TransactWriteCommand') {
      return base.send(new sdk.TransactWriteCommand({ ...input, TransactItems: input.TransactItems.map(op => {
        const entries = Object.entries(op);
        if (entries.length !== 1 || !['Put','Update','Delete','ConditionCheck'].includes(entries[0][0])) throw new Error('Unsupported transaction');
        return { [entries[0][0]]: mapInput(entries[0][1]) };
      }) }));
    }
    if (!['GetCommand','PutCommand','UpdateCommand','DeleteCommand'].includes(name)) throw new Error('Unsupported tenant operation');
    const result = await base.send(new sdk[name](mapInput(input)));
    return { ...result, ...(result.Item ? { Item: unpack(result.Item) } : {}), ...(result.Attributes ? { Attributes: unpack(result.Attributes) } : {}) };
  }};
}
function createDocumentClient() {
  const base = sdk.DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } });
  if (!process.env.SHARED_DATA_TABLE) {
    if (process.env.TENANT_ID) throw new Error('Shared table missing for tenant');
    return base; // Existing deployment remains unchanged until explicitly migrated.
  }
  const tables = Object.fromEntries(['RESIDENT','RESERVATION','PARKING_CONFIG','HOUSEHOLD','RATE_LIMIT','AUDIT_LOG'].map(kind => [kind, process.env[`${kind}_TABLE`]]));
  return scopedClient(base, { tenantId: process.env.TENANT_ID, tableName: process.env.SHARED_DATA_TABLE, tables });
}
module.exports = { createDocumentClient, scopedClient };
