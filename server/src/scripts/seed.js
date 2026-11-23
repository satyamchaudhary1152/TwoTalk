import bcrypt from 'bcryptjs';
import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { connectDatabase } from '../config/database.js';
import { User } from '../models/User.js';

try {
  await connectDatabase();
  const accounts = [
    { username: env.USER_ONE_USERNAME, email: env.USER_ONE_EMAIL, displayName: env.USER_ONE_DISPLAY_NAME, password: env.USER_ONE_PASSWORD },
    { username: env.USER_TWO_USERNAME, email: env.USER_TWO_EMAIL, displayName: env.USER_TWO_DISPLAY_NAME, password: env.USER_TWO_PASSWORD }
  ];
  for (const account of accounts) {
    const username = account.username.toLowerCase();
    const existing = await User.findOne({ username }).select('_id');
    if (existing) {
      console.log(`Skipped existing account without changing credentials: ${username}`);
      continue;
    }

    const passwordHash = await bcrypt.hash(account.password, 12);
    try {
      await User.create({
        username,
        email: account.email,
        displayName: account.displayName,
        passwordHash
      });
      console.log(`Created initial account: ${username}`);
    } catch (error) {
      if (error?.code !== 11000) throw error;
      const racedAccount = await User.findOne({ username }).select('_id');
      if (!racedAccount) throw error;
      console.log(`Skipped account created concurrently without changing credentials: ${username}`);
    }
  }
} catch (error) {
  console.error('Unable to seed TwoTalk accounts:', error);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
