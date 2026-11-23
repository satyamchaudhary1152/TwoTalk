import { isIP } from 'node:net';

const DEVELOPMENT_DNS_SERVERS = ['8.8.8.8', '8.8.4.4'];

export function selectMongoDnsServers(runtimeMode, configuredServers) {
  if (configuredServers?.trim()) {
    const servers = configuredServers.split(',').map((server) => server.trim());
    if (servers.some((server) => !server || isIP(server) === 0)) {
      throw new Error('MONGODB_DNS_SERVERS must contain comma-separated IP addresses.');
    }
    return servers;
  }

  return runtimeMode === 'production' ? null : DEVELOPMENT_DNS_SERVERS;
}
