
import mongoose from 'mongoose';
import { setServers } from 'node:dns';
import { env } from './env.js';
import { selectMongoDnsServers } from '../utils/mongodbDns.js';

export async function connectDatabase() {
  mongoose.set('strictQuery', true);

  const dnsServers = selectMongoDnsServers(env.NODE_ENV, env.MONGODB_DNS_SERVERS);
  if (dnsServers) setServers(dnsServers);

  await mongoose.connect(env.MONGODB_URI);

  console.log('MongoDB connected successfully!');
}
