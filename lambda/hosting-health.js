// Read-only readiness check. Only the Amplify origin allocated to this tenant
// is allowed; never follow redirects to an arbitrary host.
async function checkHosting(row, request = fetch) {
  const origin = `https://production.${row.appId}.amplifyapp.com`;
  if (!/^d[a-z0-9]+$/.test(row.appId || '') || row.url !== origin) return { ok:false, reason:'Invalid hosting address' };
  const get = async (path, type) => {
    const response = await request(origin + path, { redirect:'error', cache:'no-store', signal:AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error('Website is still being published');
    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes(type)) throw new Error('Website files are not ready');
    return response;
  };
  try {
    const [htmlResponse, configResponse] = await Promise.all([get('/', 'text/html'), get('/parking-config.json', 'application/json')]);
    const html = await htmlResponse.text(), config = await configResponse.json();
    if (!html.includes('id="root"') || config.mode !== 'tenant' || config.tenant?.id !== row.id || config.outputs?.auth?.user_pool_id !== row.infrastructure.UserPoolId || config.outputs?.data?.url !== row.infrastructure.ApiUrl) throw new Error('Building configuration is not ready');
    const assets = [...new Set([...html.matchAll(/(?:src|href)=["'](\/assets\/[^"']+\.(?:js|css))["']/g)].map(match=>match[1]))];
    if (!assets.some(path=>path.endsWith('.js')) || !assets.some(path=>path.endsWith('.css'))) throw new Error('Website assets are missing');
    await Promise.all(assets.map(path=>get(path, path.endsWith('.css')?'text/css':'javascript')));
    return {ok:true};
  } catch (error) {
    return {ok:false, reason:['TimeoutError','TypeError','AbortError'].includes(error.name)?'Waiting for website connectivity':error.message};
  }
}
module.exports = { checkHosting };
