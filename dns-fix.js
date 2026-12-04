const dns = require('dns');

// This script fixes the "querySrv ECONNREFUSED" error on Windows 
// by providing a fallback to Google/Cloudflare DNS when Node.js 
// fails to detect your system's DNS servers.

const servers = dns.getServers();
if (servers.length === 0 || (servers.length === 1 && servers[0] === '127.0.0.1')) {
  console.log('\x1b[33m%s\x1b[0m', '[DNS-FIX] Localhost DNS detected. Switching to Google/Cloudflare DNS for SRV resolution...');
  dns.setServers(['8.8.8.8', '1.1.1.1']);
}
