// Run in a signed-in disposable tenant administrator page. Inject only the
// other test tenant's public API URL/key as window.parkingOtherTestApi first.
async function parkingBrowserApiSmoke() {
 const config=await(await fetch('/parking-config.json')).json();
 const prefix='CognitoIdentityServiceProvider.'+config.outputs.auth.user_pool_client_id+'.';
 const key=Object.keys(localStorage).find(k=>k.startsWith(prefix)&&k.endsWith('.idToken'));
 const token=key&&localStorage.getItem(key);
 if(!token)throw new Error('Sign in to the disposable test tenant first');
 const other=window.parkingOtherTestApi;
 const passed=[];let resident,booking;
 async function gql(api,query,variables={},auth){
  const response=await fetch(api.url,{method:'POST',headers:{'content-type':'application/json',...(auth?{authorization:auth}:{'x-api-key':api.key})},body:JSON.stringify({query,variables})});
  const value=await response.json();if(!response.ok||value.errors)throw new Error(value.errors?.map(e=>e.message).join(';')||String(response.status));return value.data;
 }
 const api={url:config.outputs.data.url,key:config.outputs.data.api_key};
 try{
  await gql(api,'{listResidents{items{id}}}',{},token);passed.push('own tenant authenticated query');
  let denied=false;try{await gql(other,'{listResidents{items{id}}}',{},token);}catch(e){if(!/authoriz/i.test(e.message))throw e;denied=true;}
  if(!denied)throw new Error('Cross-tenant token was accepted');passed.push('other tenant rejects same token');
  const suffix=Date.now();
  resident=(await gql(api,'mutation($i:CreateResidentWithCognitoInput!){createResidentWithCognito(input:$i){id email residentCode userId}}',{i:{email:`browser-qa-${suffix}@example.com`,name:'Disposable browser test',building:'BROWSER-QA',floor:'1',unitNumber:'QA1',plate:'QA'+String(suffix).slice(-7)}},token)).createResidentWithCognito;
  passed.push('create resident through AppSync and Cognito');
  const verify=(await gql(other,'mutation($code:String!){verifyResidentCredentials(residentCode:$code,unitNumber:"QA1"){isValid}}',{code:resident.residentCode})).verifyResidentCredentials;
  if(verify.isValid)throw new Error('Resident code leaked across tenants');passed.push('resident code rejected in other tenant');
  booking=(await gql(api,'mutation($i:CreateReservationInput!){createReservation(input:$i){id householdId}}',{i:{residentCode:resident.residentCode,unitNumber:'QA1',guestPlate:'BQ'+String(suffix).slice(-7),guestMobile:'+14165551234',guestEmail:`browser-guest-${suffix}@example.com`,startTime:new Date().toISOString(),endTime:new Date(Date.now()+3600000).toISOString()}})).createReservation;
  passed.push('public guest reservation through AppSync');
  const row=await gql(api,'query($id:ID!){getReservation(id:$id){id householdId}}',{id:booking.id},token);
  if(row.getReservation.id!==booking.id)throw new Error('Booking not readable by its administrator');
  await gql(api,'mutation($i:UpdateReservationInput!){updateReservation(input:$i){id endTime}}',{i:{id:booking.id,endTime:new Date(Date.now()+7200000).toISOString()}},token);passed.push('admin reads and extends booking');
  await gql(api,'mutation($id:ID!){cancelReservation(id:$id){id status}}',{id:booking.id},token);passed.push('admin cancels booking');
 }finally{
  if(booking)await gql(api,'mutation($id:ID!){deleteReservation(id:$id){id}}',{id:booking.id},token);
  if(resident)await gql(api,'mutation($id:ID!){deleteResident(id:$id){id}}',{id:resident.id},token);
 }
 return {passed,cleanup:'Test booking deleted and resident account disabled',tenant:config.tenant.id};
}
