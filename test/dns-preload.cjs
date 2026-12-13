// Optional test-process DNS override. Never changes machine DNS or production.
// Used when the local Windows DNS server times out on newly created AWS hosts.
if (process.env.TEST_DNS_SERVER) {
  const dns=require('node:dns'),net=require('node:net');
  const resolver=new dns.Resolver({timeout:5000,tries:2});
  resolver.setServers([process.env.TEST_DNS_SERVER]);
  const original=dns.lookup;
  dns.lookup=(hostname,options,callback)=>{
    if(typeof options==='function'){callback=options;options={};}
    if(net.isIP(hostname))return original(hostname,options,callback);
    resolver.resolve4(hostname,(error,addresses)=>{
      if(error)return callback(error);
      if(options?.all)callback(null,addresses.map(address=>({address,family:4})));
      else callback(null,addresses[0],4);
    });
  };
}
