
import mongoose from 'mongoose';
import { setServers } from 'node:dns';
import { env } from './env.js';

export async function connectDatabase() {
  mongoose.set('strictQuery', true);

  // Fix MongoDB SRV DNS resolution in local development
  if (process.env.NODE_ENV !== 'production') {
    setServers(['8.8.8.8', '8.8.4.4']);
  }

  await mongoose.connect(env.MONGODB_URI);

  console.log('MongoDB connected successfully!');
}
