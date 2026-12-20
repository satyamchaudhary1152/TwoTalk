import http from 'node:http';
import { app } from './app.js';
import { env } from './config/env.js';
import { connectDatabase } from './config/database.js';
import { initializeSockets } from './sockets/index.js';
import { User } from './models/User.js';
import { startPushNotificationWorker } from './services/pushNotifications.js';
import { startStudySessionWorker } from './services/studySessions.js';

const server = http.createServer(app);

try {
  await connectDatabase();
  await User.updateMany({ isOnline: true }, { $set: { isOnline: false, lastSeen: new Date() } });
  initializeSockets(server);
  startPushNotificationWorker();
  startStudySessionWorker();
  server.listen(env.PORT, () => {
    console.log(`TwoTalk API listening on port ${env.PORT}`);
  });
} catch (error) {
  console.error('Unable to start TwoTalk API:', error);
  process.exitCode = 1;
}
