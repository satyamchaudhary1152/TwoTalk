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
    const passwordHash = await bcrypt.hash(account.password, 12);
    await User.findOneAndUpdate(
      { username: account.username.toLowerCase() },
      {
        $set: {
          username: account.username,
          email: account.email,
          displayName: account.displayName,
          passwordHash
        }
      },
      { upsert: true, new: true, runValidators: true, setDefaultsOnInsert: true }
    );
    console.log(`Seeded authorized account: ${account.username}`);
  }
} catch (error) {
  console.error('Unable to seed TwoTalk accounts:', error);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
