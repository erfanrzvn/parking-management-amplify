import React from 'react';
import ReactDOM from 'react-dom/client';
import { Amplify } from 'aws-amplify';
import legacyOutputs from '../amplify_outputs.json';
import './index.css';
import './styles/layout.css';
const root = ReactDOM.createRoot(document.getElementById('root')!);
async function loadConfiguration() {
  for (let attempt=0;attempt<3;attempt++) {
    try {
      const response=await fetch('/parking-config.json',{cache:'no-store',signal:AbortSignal.timeout(6000)});
      if(!response.ok)throw new Error('Configuration not ready');
      return await response.json();
    } catch(error) {
      if(attempt===2)throw new Error('This building is taking longer to respond. Please retry.');
      await new Promise(resolve=>setTimeout(resolve,500*(attempt+1)));
    }
  }
}
async function boot() {
  const config = await loadConfiguration();
  if (!['legacy','tenant','platform'].includes(config.mode)) throw new Error('Invalid building configuration');
  if (config.mode !== 'legacy' && !config.outputs?.auth?.user_pool_id) throw new Error('Incomplete building configuration');
  Amplify.configure(config.mode === 'legacy' ? legacyOutputs : config.outputs);
  if (config.mode === 'platform') {
    document.title = 'Parking Platform | Owner Console';
    if (!/^https:\/\//.test(config.platformApi || '')) throw new Error('Missing platform API');
    const { default: PlatformConsole } = await import('./components/PlatformConsole');
    root.render(<React.StrictMode><PlatformConsole apiUrl={config.platformApi}/></React.StrictMode>);
  } else {
    const { default: App } = await import('./App');
    document.title = config.tenant?.name ? `${config.tenant.name} | Parking` : 'Parking Management System';
    root.render(<React.StrictMode>{config.tenant?.name && <div className="tenant-banner">{config.tenant.name}</div>}<App buildingName={config.tenant?.name}/></React.StrictMode>);
  }
}
function start() {
  root.render(<main className="boot-state" role="status"><h1>Opening your parking…</h1><p>Connecting to this building.</p></main>);
  void boot().catch(error => root.render(<main className="boot-state"><h1>Let’s try that again</h1><p role="alert">{error.message || 'Unable to load this building.'}</p><button className="btn-primary" onClick={start}>Retry connection</button></main>));
}
start();
