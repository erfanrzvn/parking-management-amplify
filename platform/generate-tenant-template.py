import json,re
from pathlib import Path
R=lambda n:{'Ref':n}
A=lambda n,a:{'Fn::GetAtt':[n,a]}
S=lambda s:{'Fn::Sub':s}
def resource(t,p,**kw):return {'Type':t,'Properties':p,**kw}
schema=Path('schema.graphql').read_text(encoding='utf-8-sig')
params={k:{'Type':'String'} for k in ['TenantId','TenantName','SharedDataTable','CodeBucket','CodeKey']}
params['ApiKeyExpires']={'Type':'Number'}
res={}
res['UserPool']=resource('AWS::Cognito::UserPool',{'UserPoolName':S('parking-${TenantId}'),'UsernameAttributes':['email'],'UsernameConfiguration':{'CaseSensitive':False},'AdminCreateUserConfig':{'AllowAdminCreateUserOnly':True},'Policies':{'PasswordPolicy':{'MinimumLength':8,'RequireUppercase':True,'RequireLowercase':True,'RequireNumbers':True,'RequireSymbols':True,'TemporaryPasswordValidityDays':7}},'Schema':[{'Name':'email','Required':True,'Mutable':True}]})
res['UserPoolClient']=resource('AWS::Cognito::UserPoolClient',{'UserPoolId':R('UserPool'),'GenerateSecret':False,'ExplicitAuthFlows':['ALLOW_USER_SRP_AUTH','ALLOW_REFRESH_TOKEN_AUTH'],'PreventUserExistenceErrors':'ENABLED'})
for g in ['ADMIN','RESIDENT','GUARD']:res[g+'Group']=resource('AWS::Cognito::UserPoolGroup',{'UserPoolId':R('UserPool'),'GroupName':g})
res['Api']=resource('AWS::AppSync::GraphQLApi',{'Name':S('parking-${TenantId}'),'AuthenticationType':'API_KEY','AdditionalAuthenticationProviders':[{'AuthenticationType':'AMAZON_COGNITO_USER_POOLS','UserPoolConfig':{'UserPoolId':R('UserPool'),'AwsRegion':R('AWS::Region')}}]})
res['Schema']=resource('AWS::AppSync::GraphQLSchema',{'ApiId':A('Api','ApiId'),'Definition':schema})
res['ApiKey']=resource('AWS::AppSync::ApiKey',{'ApiId':A('Api','ApiId'),'Expires':R('ApiKeyExpires')})
assume=lambda svc:{'Version':'2012-10-17','Statement':[{'Effect':'Allow','Principal':{'Service':svc},'Action':'sts:AssumeRole'}]}
res['RuntimeRole']=resource('AWS::IAM::Role',{'RoleName':S('parking-tenant-${TenantId}-api'),'AssumeRolePolicyDocument':assume('lambda.amazonaws.com'),'ManagedPolicyArns':[S('arn:${AWS::Partition}:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole')],'Policies':[{'PolicyName':'TenantPartitionOnly','PolicyDocument':{'Version':'2012-10-17','Statement':[{'Effect':'Allow','Action':['dynamodb:GetItem','dynamodb:PutItem','dynamodb:UpdateItem','dynamodb:DeleteItem','dynamodb:Query','dynamodb:ConditionCheckItem'],'Resource':S('arn:${AWS::Partition}:dynamodb:${AWS::Region}:${AWS::AccountId}:table/${SharedDataTable}'),'Condition':{'ForAllValues:StringEquals':{'dynamodb:LeadingKeys':[S('TENANT#${TenantId}')]}}},{'Effect':'Allow','Action':['cognito-idp:AdminCreateUser','cognito-idp:AdminAddUserToGroup','cognito-idp:AdminDeleteUser','cognito-idp:AdminDisableUser','cognito-idp:AdminUpdateUserAttributes','cognito-idp:ListUsersInGroup','cognito-idp:AdminListGroupsForUser','cognito-idp:AdminGetUser','cognito-idp:AdminEnableUser','cognito-idp:AdminUserGlobalSignOut'],'Resource':A('UserPool','Arn')}]}}]})
env={kind+'_TABLE':kind for kind in ['RESIDENT','RESERVATION','PARKING_CONFIG','HOUSEHOLD','RATE_LIMIT','AUDIT_LOG']}
env.update({'TENANT_ID':R('TenantId'),'SHARED_DATA_TABLE':R('SharedDataTable'),'USER_POOL_ID':R('UserPool')})
res['ApiFunction']=resource('AWS::Lambda::Function',{'FunctionName':S('parking-tenant-${TenantId}-api'),'Runtime':'nodejs22.x','Handler':'api.handler','MemorySize':512,'Timeout':30,'Role':A('RuntimeRole','Arn'),'Code':{'S3Bucket':R('CodeBucket'),'S3Key':R('CodeKey')},'Environment':{'Variables':env}})
res['AppSyncRole']=resource('AWS::IAM::Role',{'RoleName':S('parking-tenant-${TenantId}-appsync'),'AssumeRolePolicyDocument':assume('appsync.amazonaws.com'),'Policies':[{'PolicyName':'InvokeTenantApi','PolicyDocument':{'Version':'2012-10-17','Statement':[{'Effect':'Allow','Action':'lambda:InvokeFunction','Resource':A('ApiFunction','Arn')}]}}]})
res['DataSource']=resource('AWS::AppSync::DataSource',{'ApiId':A('Api','ApiId'),'Name':'TenantApi','Type':'AWS_LAMBDA','ServiceRoleArn':A('AppSyncRole','Arn'),'LambdaConfig':{'LambdaFunctionArn':A('ApiFunction','Arn')}})
code=Path('scripts/appsync-runtime.js').read_text(encoding='utf-8-sig')
for typename,body in re.findall(r'type (Query|Mutation)\s*\{([^}]+)\}',schema):
 for name in re.findall(r'^\s*(\w+)\s*(?:\(|:)',body,re.M):
  res[typename+name]=resource('AWS::AppSync::Resolver',{'ApiId':A('Api','ApiId'),'TypeName':typename,'FieldName':name,'DataSourceName':A('DataSource','Name'),'Kind':'UNIT','Runtime':{'Name':'APPSYNC_JS','RuntimeVersion':'1.0.0'},'Code':code},DependsOn='Schema')
outputs={'UserPoolId':R('UserPool'),'UserPoolClientId':R('UserPoolClient'),'ApiId':A('Api','ApiId'),'ApiUrl':A('Api','GraphQLUrl'),'ApiKey':A('ApiKey','ApiKey'),'ApiKeyId':R('ApiKey'),'FunctionName':R('ApiFunction')}
Path('platform/tenant-stack.json').write_text(json.dumps({'AWSTemplateFormatVersion':'2010-09-09','Description':'Independent parking customer runtime with IAM-isolated shared storage','Parameters':params,'Resources':res,'Outputs':{k:{'Value':v} for k,v in outputs.items()}},indent=2))
