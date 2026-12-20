import { env } from '../config/env.js';
import { Group } from '../models/Group.js';
import { GroupMessage } from '../models/GroupMessage.js';
import { User } from '../models/User.js';
import { getEffectivePreferencesForUsers, serializeUserForViewer } from './privacy.js';

const objectIdPattern = /^[a-f\d]{24}$/i;

export function groupError(message, status) {
  return Object.assign(new Error(message), { status });
}
export function isGroupMember(group, userId) {
  return group?.members?.some((member) => String(member.userId) === String(userId)) ?? false;
}

export function groupMemberRole(group, userId) {
  return group?.members?.find((member) => String(member.userId) === String(userId))?.role ?? null;
}

export function assertGroupPermission(group, userId, permission) {
  const role = groupMemberRole(group, userId);
  if (!role) throw groupError('Group not found.', 404);

  if (permission === 'manage') {
    if (role !== 'owner' && role !== 'admin') throw groupError('Group administrator access required.', 403);
    return role;
  }
  if (permission === 'owner' && role !== 'owner') {
    throw groupError('Only the group owner can do this.', 403);
  }
  if (permission === 'invite' && role === 'member' && !group.settings?.memberCanInvite) {
    throw groupError('Group administrator access required.', 403);
  }
  if (permission === 'edit' && role === 'member' && !group.settings?.memberCanEditGroup) {
    throw groupError('Group administrator access required.', 403);
  }
  if (permission === 'send' && role === 'member' && group.settings?.memberCanSendMessages === false) {
    throw groupError('Group administrators have disabled member messages.', 403);
  }
  if (permission === 'createLink' && role === 'member' && !group.settings?.memberCanCreateInviteLinks) {
    throw groupError('Group administrator access required.', 403);
  }
  return role;
}

export async function findActiveGroup(groupId, userId) {
  if (!objectIdPattern.test(String(groupId))) throw groupError('Invalid group ID.', 400);
  return Group.findOne({
    _id: groupId,
    deletedAt: null,
    'members.userId': userId
  });
}

export async function requireActiveGroup(groupId, userId) {
  const group = await findActiveGroup(groupId, userId);
  if (!group) throw groupError('Group not found.', 404);
  return group;
}

export async function addGroupMember(groupId, userId, joinedAt = new Date()) {
  const group = await Group.findOneAndUpdate({
    _id: groupId,
    deletedAt: null,
    'members.userId': { $ne: userId },
    $expr: { $lt: [{ $size: '$members' }, env.GROUP_MAX_MEMBERS] }
  }, {
    $push: { members: { userId, role: 'member', joinedAt } }
  }, { new: true, runValidators: true });

  if (group) return group;
  const current = await Group.findOne({ _id: groupId, deletedAt: null });
  if (!current) throw groupError('Group not found.', 404);
  if (isGroupMember(current, userId)) return current;
  throw groupError('This group is full.', 409);
}

export async function serializeGroup(group, viewerId, userCache = null, preferenceCache = null) {
  if (!group) return null;
  const memberIds = group.members.map((member) => String(member.userId?._id ?? member.userId));
  let usersById = userCache;
  let preferencesByUser = preferenceCache;
  if (!usersById || !preferencesByUser) {
    const [users, preferences] = await Promise.all([
      User.find({ _id: { $in: memberIds } }).select('_id username displayName profilePicture isOnline lastSeen'),
      getEffectivePreferencesForUsers(memberIds)
    ]);
    usersById = new Map(users.map((user) => [String(user._id), user]));
    preferencesByUser = preferences;
  }

  const members = group.members.map((member) => {
    const memberId = String(member.userId?._id ?? member.userId);
    const user = usersById.get(memberId);
    if (!user) return null;
    const serialized = {
      ...serializeUserForViewer(user, viewerId, preferencesByUser.get(memberId)),
      role: member.role,
      joinedAt: member.joinedAt
    };
    if (memberId === String(viewerId)) {
      serialized.studyActivityVisible = member.studyActivityVisible !== false;
      serialized.notificationLevel = member.notificationLevel ?? 'all';
    }
    return serialized;
  }).filter(Boolean);

  const viewerRole = groupMemberRole(group, viewerId);
  const viewerMember = group.members.find((member) => String(member.userId?._id ?? member.userId) === String(viewerId));
  const unreadAfter = viewerMember?.historyCutoffAt > viewerMember?.lastReadAt
    ? viewerMember.historyCutoffAt
    : viewerMember?.lastReadAt;
  const unreadCount = viewerMember && group.lastMessageAt
    ? await GroupMessage.countDocuments({
      groupId: group._id,
      senderId: { $ne: viewerId },
      deletedAt: null,
      createdAt: { $gt: unreadAfter ?? new Date(0) }
    })
    : 0;
  const activeInvitations = (group.invitations ?? [])
    .filter((invite) => (
      invite.expiresAt > new Date()
      && (viewerRole === 'owner' || viewerRole === 'admin' || String(invite.invitedBy) === String(viewerId))
    ))
    .map((invite) => ({
      id: String(invite._id),
      invitedUserId: invite.invitedUserId ? String(invite.invitedUserId) : null,
      invitedBy: String(invite.invitedBy),
      expiresAt: invite.expiresAt,
      createdAt: invite.createdAt
    }));

  return {
    _id: String(group._id),
    name: group.name,
    description: group.description,
    avatarUrl: group.avatarUrl,
    ownerId: String(group.ownerId),
    visibility: group.visibility,
    settings: {
      memberCanInvite: group.settings?.memberCanInvite ?? false,
      memberCanEditGroup: group.settings?.memberCanEditGroup ?? false,
      memberCanSendMessages: group.settings?.memberCanSendMessages !== false,
      memberCanCreateInviteLinks: group.settings?.memberCanCreateInviteLinks ?? false,
      adminApprovalRequired: group.settings?.adminApprovalRequired ?? false,
      studyActivityVisibility: group.settings?.studyActivityVisibility ?? 'members',
      weeklyStudyGoalMinutes: group.settings?.weeklyStudyGoalMinutes ?? 600
    },
    memberCount: group.members.length,
    memberLimit: env.GROUP_MAX_MEMBERS,
    unreadCount,
    members,
    invitations: activeInvitations,
    lastMessageAt: group.lastMessageAt,
    deletedAt: group.deletedAt,
    createdAt: group.createdAt,
    updatedAt: group.updatedAt
  };
}

export async function serializeGroups(groups, viewerId) {
  const memberIds = [...new Set(groups.flatMap((group) => (
    group.members.map((member) => String(member.userId?._id ?? member.userId))
  )))];
  if (!memberIds.length) return [];
  const [users, preferences] = await Promise.all([
    User.find({ _id: { $in: memberIds } }).select('_id username displayName profilePicture isOnline lastSeen'),
    getEffectivePreferencesForUsers(memberIds)
  ]);
  const usersById = new Map(users.map((user) => [String(user._id), user]));
  return Promise.all(groups.map((group) => serializeGroup(group, viewerId, usersById, preferences)));
}
