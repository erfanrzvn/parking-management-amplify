import React from 'react';
import ReactDOM from 'react-dom/client';
import { Amplify } from 'aws-amplify';
import legacyOutputs from '../amplify_outputs.json';
import './index.css';
import './styles/layout.css';
async function boot() {
  const response = await fetch('/parking-config.json', { cache: 'no-store' });
  if (!response.ok) throw new Error('This building configuration could not be loaded. Please try again.');
  const config = await response.json();
  if (!['legacy','tenant','platform'].includes(config.mode)) throw new Error('Invalid building configuration');
  if (config.mode !== 'legacy' && !config.outputs?.auth?.user_pool_id) throw new Error('Incomplete building configuration');
  Amplify.configure(config.mode === 'legacy' ? legacyOutputs : config.outputs);
  const root = ReactDOM.createRoot(document.getElementById('root')!);
  if (config.mode === 'platform') {
    document.title = 'Parking Platform | Owner Console';
    if (!/^https:\/\//.test(config.platformApi || '')) throw new Error('Missing platform API');
    const { default: PlatformConsole } = await import('./components/PlatformConsole');
    root.render(<React.StrictMode><PlatformConsole apiUrl={config.platformApi}/></React.StrictMode>);
  } else {
    const { default: App } = await import('./App');
    document.title = config.tenant?.name ? `${config.tenant.name} | Parking` : 'Parking Management System';
    root.render(<React.StrictMode>{config.tenant?.name && <div className="tenant-banner">{config.tenant.name}</div>}<App/></React.StrictMode>);
  }
}
boot().catch(error => {
  const node=document.getElementById('root')!;
  node.textContent=error.message || 'Unable to load this building. Please refresh.';
  node.setAttribute('role','alert');
});
