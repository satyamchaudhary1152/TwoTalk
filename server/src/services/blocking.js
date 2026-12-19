import BlockedUser from '../models/BlockedUser.js';

export async function isBlockedBetween(userA, userB) {
  const blocked = await BlockedUser.exists({
    $or: [
      {
        ownerId: userA,
        blockedUserId: userB
      },
      {
        ownerId: userB,
        blockedUserId: userA
      }
    ]
  });

  return Boolean(blocked);
}