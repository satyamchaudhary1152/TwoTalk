import { randomBytes, createHash } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { env } from '../config/env.js';
import { authenticate } from '../middleware/auth.js';
import BlockedUser from '../models/BlockedUser.js';
import { Group } from '../models/Group.js';
import { GroupMessage } from '../models/GroupMessage.js';
import { StudySession } from '../models/StudySession.js';
import { User } from '../models/User.js';
import { emitToGroup, emitToUser, removeGroupSockets, removeUserFromGroupSockets } from '../sockets/index.js';
import { createGroupMessage, serializeGroupMessages } from '../services/groupMessages.js';
import {
  broadcastGroupStudyActivity,
  closeGroupStudySessions,
  getGroupStudyDashboard
} from '../services/studySessions.js';
import {
  assertGroupPermission,
  groupError,
  groupMemberRole,
  isGroupMember,
  requireActiveGroup,
  serializeGroup,
  serializeGroups
} from '../services/groups.js';

const router = Router();
const objectIdPattern = /^[a-f\d]{24}$/i;
const groupIdSchema = z.string().regex(objectIdPattern, 'Invalid group ID.');
const createGroupSchema = z.object({
  name: z.string().trim().min(1).max(60),
  description: z.string().trim().max(500).optional().default(''),
  visibility: z.enum(['private', 'invite']).optional().default('private'),
  avatarUrl: z.string().max(2048).optional(),
  avatarPublicId: z.string().max(512).optional(),
  inviteUserIds: z.array(z.string().regex(objectIdPattern)).max(9).optional().default([])
}).strict()
  .refine((value) => new Set(value.inviteUserIds).size === value.inviteUserIds.length, 'Duplicate invitations are not allowed.')
  .refine(
    (value) => ('avatarUrl' in value) === ('avatarPublicId' in value),
    'Avatar URL and public ID must be provided together.'
  );
const patchGroupSchema = z.object({
  name: z.string().trim().min(1).max(60).optional(),
  description: z.string().trim().max(500).optional(),
  visibility: z.enum(['private', 'invite']).optional(),
  avatarUrl: z.string().max(2048).optional(),
  avatarPublicId: z.string().max(512).optional(),
  settings: z.object({
    memberCanInvite: z.boolean().optional(),
    memberCanEditGroup: z.boolean().optional(),
    memberCanSendMessages: z.boolean().optional(),
    memberCanCreateInviteLinks: z.boolean().optional(),
    adminApprovalRequired: z.boolean().optional(),
    studyActivityVisibility: z.enum(['members', 'admins', 'hidden']).optional(),
    weeklyStudyGoalMinutes: z.number().int().min(60).max(10080).optional()
  }).strict().optional()
}).strict()
  .refine((value) => Object.keys(value).length > 0, 'Provide at least one group setting.')
  .refine(
    (value) => ('avatarUrl' in value) === ('avatarPublicId' in value),
    'Avatar URL and public ID must be provided together.'
  );
const invitationSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('direct'), userId: z.string().regex(objectIdPattern) }).strict(),
  z.object({ type: z.literal('link') }).strict()
]);
const roleSchema = z.object({ role: z.enum(['admin', 'member']) }).strict();
const memberPreferencesSchema = z.object({
  studyActivityVisible: z.boolean().optional(),
  notificationLevel: z.enum(['all', 'mentions', 'muted']).optional()
}).strict().refine((value) => Object.keys(value).length > 0, 'Provide at least one preference.');
const textMessageSchema = z.object({
  type: z.literal('text'),
  text: z.string().trim().min(1).max(5000),
  replyTo: z.string().regex(objectIdPattern).optional(),
  clientMessageId: z.string().min(1).max(100)
}).strict();
const imageMessageSchema = z.object({
  type: z.literal('image'),
  text: z.string().max(5000).optional().default(''),
  imageUrl: z.string().url(),
  imagePublicId: z.string().min(1).max(512),
  replyTo: z.string().regex(objectIdPattern).optional(),
  clientMessageId: z.string().min(1).max(100)
}).strict();
const reactionSchema = z.object({ emoji: z.string().min(1).max(12) }).strict();
const editMessageSchema = z.object({ text: z.string().trim().min(1).max(5000) }).strict();

router.use(authenticate);

function inviteTokenHash(token) {
  return createHash('sha256').update(token).digest('hex');
}

function inviteExpiry(now = new Date()) {
  return new Date(now.getTime() + env.GROUP_INVITE_TTL_DAYS * 24 * 60 * 60 * 1000);
}

function validateGroupAvatar(input, userId) {
  if (input.avatarUrl === undefined) return;
  if (input.avatarUrl === '' && input.avatarPublicId === '') return;
  let url;
  try {
    url = new URL(input.avatarUrl);
  } catch {
    throw groupError('A valid uploaded group avatar is required.', 400);
  }
  const prefix = `twotalk/user_${String(userId)}/`;
  if (
    url.protocol !== 'https:'
    || url.hostname !== 'res.cloudinary.com'
    || !input.avatarPublicId.startsWith(prefix)
    || !url.pathname.includes(`/${input.avatarPublicId}`)
  ) {
    throw groupError('A valid group avatar uploaded by this account is required.', 400);
  }
}

async function ensureGroupMembersNotBlocked(group, candidateId) {
  const memberIds = group.members
    .map((member) => member.userId)
    .filter((memberId) => String(memberId) !== String(candidateId));
  if (!memberIds.length) return;
  const blocked = await BlockedUser.exists({
    $or: [
      { ownerId: { $in: memberIds }, blockedUserId: candidateId },
      { ownerId: candidateId, blockedUserId: { $in: memberIds } }
    ]
  });
  if (blocked) throw groupError('This user cannot join the group.', 403);
}

router.get('/invitations/received', async (req, res, next) => {
  try {
    const groups = await Group.find({
      'invitations.invitedUserId': req.user._id,
      deletedAt: null
    }).select('name avatarUrl ownerId invitations');
    const invitations = groups.flatMap((group) => group.invitations
      .filter((invite) => (
        String(invite.invitedUserId) === String(req.user._id)
        && invite.expiresAt > new Date()
      ))
      .map((invite) => ({
        id: String(invite._id),
        group: { _id: String(group._id), name: group.name, avatarUrl: group.avatarUrl },
        invitedBy: String(invite.invitedBy),
        expiresAt: invite.expiresAt,
        createdAt: invite.createdAt
      })));
    res.json({ invitations });
  } catch (error) {
    next(error);
  }
});

router.get('/', async (req, res, next) => {
  try {
    const groups = await Group.find({
      'members.userId': req.user._id,
      deletedAt: null
    }).sort({ updatedAt: -1 });
    res.json({ groups: await serializeGroups(groups, req.user._id) });
  } catch (error) {
    next(error);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const input = createGroupSchema.parse(req.body);
    const { inviteUserIds: requestedInviteIds, ...groupInput } = input;
    validateGroupAvatar(groupInput, req.user._id);
    const inviteIds = requestedInviteIds.filter((id) => id !== String(req.user._id));
    const targets = inviteIds.length
      ? await User.find({ _id: { $in: inviteIds } }).select('_id')
      : [];
    if (targets.length !== inviteIds.length) {
      return res.status(404).json({ error: 'One or more invited users were not found.' });
    }
    await ensureGroupMembersNotBlocked({
      members: [{ userId: req.user._id }, ...inviteIds.map((userId) => ({ userId }))]
    }, req.user._id);
    const now = new Date();
    const invitations = inviteIds.map((userId) => ({
      invitedBy: req.user._id,
      invitedUserId: userId,
      expiresAt: inviteExpiry(now)
    }));
    const group = await Group.create({
      ...groupInput,
      ownerId: req.user._id,
      members: [{ userId: req.user._id, role: 'owner' }],
      invitations
    });
    res.status(201).json({ group: await serializeGroup(group, req.user._id) });
  } catch (error) {
    next(error);
  }
});

router.get('/:groupId', async (req, res, next) => {
  try {
    const group = await requireActiveGroup(req.params.groupId, req.user._id);
    res.json({ group: await serializeGroup(group, req.user._id) });
  } catch (error) {
    next(error);
  }
});

router.get('/:groupId/messages', async (req, res, next) => {
  try {
    const groupId = groupIdSchema.parse(req.params.groupId);
    const group = await requireActiveGroup(groupId, req.user._id);
    const query = z.object({
      before: z.string().regex(objectIdPattern).optional(),
      limit: z.coerce.number().int().min(1).max(100).default(40)
    }).strict().parse(req.query);
    const filter = { groupId, deletedAt: null };
    const member = group.members.find((item) => String(item.userId) === String(req.user._id));
    if (member?.historyCutoffAt) filter.createdAt = { $gt: member.historyCutoffAt };
    if (query.before) {
      const cursor = await GroupMessage.findOne({ _id: query.before, groupId, deletedAt: null }).select('createdAt');
      if (!cursor) return res.status(400).json({ error: 'Invalid message cursor.' });
      filter.$or = [
        { createdAt: { $lt: cursor.createdAt } },
        { createdAt: cursor.createdAt, _id: { $lt: cursor._id } }
      ];
    }
    const descending = await GroupMessage.find(filter)
      .sort({ createdAt: -1, _id: -1 })
      .limit(query.limit);
    const messages = descending.reverse();
    res.json({
      messages: await serializeGroupMessages(messages, req.user._id, groupId),
      hasMore: descending.length === query.limit,
      nextCursor: messages[0]?._id ? String(messages[0]._id) : null
    });
  } catch (error) {
    next(error);
  }
});

router.get('/:groupId/shared', async (req, res, next) => {
  try {
    const groupId = groupIdSchema.parse(req.params.groupId);
    await requireActiveGroup(groupId, req.user._id);
    const messages = await GroupMessage.find({
      groupId,
      deletedAt: null,
      $or: [
        { type: 'image' },
        { text: { $regex: /https?:\/\/[^\s]+/i } }
      ]
    }).sort({ createdAt: -1 }).limit(100).lean();
    const media = messages
      .filter((message) => message.type === 'image' && message.imageUrl)
      .map((message) => ({
        _id: String(message._id),
        imageUrl: message.imageUrl,
        createdAt: message.createdAt
      }));
    const links = messages.flatMap((message) => (
      (message.text.match(/https?:\/\/[^\s]+/gi) ?? []).map((url) => ({
        _id: String(message._id),
        url: url.replace(/[),.;]+$/, ''),
        createdAt: message.createdAt
      }))
    ));
    res.json({ media, links });
  } catch (error) {
    next(error);
  }
});

router.delete('/:groupId/messages', async (req, res, next) => {
  try {
    const groupId = groupIdSchema.parse(req.params.groupId);
    const group = await requireActiveGroup(groupId, req.user._id);
    const now = new Date();
    const updated = await Group.findOneAndUpdate({
      _id: group._id,
      deletedAt: null,
      'members.userId': req.user._id
    }, {
      $max: {
        'members.$.historyCutoffAt': now,
        'members.$.lastReadAt': now
      }
    }, { new: true, runValidators: true });
    if (!updated) return res.status(409).json({ error: 'Group membership changed. Reload and try again.' });
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

router.get('/:groupId/study', async (req, res, next) => {
  try {
    const groupId = groupIdSchema.parse(req.params.groupId);
    res.json(await getGroupStudyDashboard(groupId, req.user._id));
  } catch (error) {
    next(error);
  }
});

router.post('/:groupId/messages', async (req, res, next) => {
  try {
    const groupId = groupIdSchema.parse(req.params.groupId);
    const input = z.discriminatedUnion('type', [textMessageSchema, imageMessageSchema]).parse(req.body);
    if (input.type === 'image') {
      const publicIdPrefix = `twotalk/user_${String(req.user._id)}/`;
      let url;
      try {
        url = new URL(input.imageUrl);
      } catch {
        return res.status(400).json({ error: 'A valid uploaded image is required.' });
      }
      if (
        url.protocol !== 'https:'
        || url.hostname !== 'res.cloudinary.com'
        || !input.imagePublicId.startsWith(publicIdPrefix)
        || !url.pathname.includes(`/${input.imagePublicId}`)
      ) {
        return res.status(400).json({ error: 'A valid image uploaded by this account is required.' });
      }
    }
    const message = await createGroupMessage({
      groupId,
      senderId: req.user._id,
      input
    });
    const [serialized] = await serializeGroupMessages([message], req.user._id, groupId);
    emitToGroup(groupId, 'group_message_created', serialized);
    res.status(201).json({ message: serialized });
  } catch (error) {
    next(error);
  }
});

router.patch('/:groupId/messages/:messageId', async (req, res, next) => {
  try {
    const groupId = groupIdSchema.parse(req.params.groupId);
    const messageId = z.string().regex(objectIdPattern).parse(req.params.messageId);
    await requireActiveGroup(groupId, req.user._id);
    const { text } = editMessageSchema.parse(req.body);
    const updated = await GroupMessage.findOneAndUpdate({
      _id: messageId,
      groupId,
      senderId: req.user._id,
      type: 'text',
      deletedAt: null
    }, {
      $set: { text, isEdited: true, editedAt: new Date() }
    }, { new: true, runValidators: true });
    if (!updated) return res.status(404).json({ error: 'Message not found or cannot be edited.' });
    const [serialized] = await serializeGroupMessages([updated], req.user._id, groupId);
    emitToGroup(groupId, 'group_message_updated', serialized);
    res.json({ message: serialized });
  } catch (error) {
    next(error);
  }
});

router.post('/:groupId/messages/:messageId/reactions', async (req, res, next) => {
  try {
    const groupId = groupIdSchema.parse(req.params.groupId);
    const messageId = z.string().regex(objectIdPattern).parse(req.params.messageId);
    await requireActiveGroup(groupId, req.user._id);
    const { emoji } = reactionSchema.parse(req.body);
    const existing = await GroupMessage.findOne({
      _id: messageId,
      groupId,
      deletedAt: null
    });
    if (!existing) return res.status(404).json({ error: 'Message not found.' });
    const previous = existing.reactions.find((reaction) => String(reaction.userId) === String(req.user._id));
    if (previous?.emoji === emoji) {
      await GroupMessage.updateOne({ _id: messageId, groupId }, {
        $pull: { reactions: { userId: req.user._id } }
      });
    } else if (previous) {
      await GroupMessage.updateOne({
        _id: messageId,
        groupId,
        'reactions.userId': req.user._id
      }, { $set: { 'reactions.$.emoji': emoji } });
    } else {
      const result = await GroupMessage.updateOne({
        _id: messageId,
        groupId,
        'reactions.userId': { $ne: req.user._id }
      }, { $push: { reactions: { userId: req.user._id, emoji } } });
      if (!result.modifiedCount) return res.status(409).json({ error: 'Reaction changed. Try again.' });
    }
    const updated = await GroupMessage.findOne({ _id: messageId, groupId });
    const [serialized] = await serializeGroupMessages([updated], req.user._id, groupId);
    emitToGroup(groupId, 'group_message_updated', serialized);
    res.json({ message: serialized });
  } catch (error) {
    next(error);
  }
});

router.delete('/:groupId/messages/:messageId', async (req, res, next) => {
  try {
    const groupId = groupIdSchema.parse(req.params.groupId);
    const messageId = z.string().regex(objectIdPattern).parse(req.params.messageId);
    const group = await requireActiveGroup(groupId, req.user._id);
    const role = groupMemberRole(group, req.user._id);
    const message = await GroupMessage.findOne({ _id: messageId, groupId, deletedAt: null });
    if (!message) return res.status(404).json({ error: 'Message not found.' });
    if (String(message.senderId) !== String(req.user._id) && role === 'member') {
      return res.status(403).json({ error: 'You cannot delete this message.' });
    }
    const updated = await GroupMessage.findOneAndUpdate({
      _id: messageId,
      groupId,
      deletedAt: null,
      ...(String(message.senderId) === String(req.user._id)
        ? { senderId: req.user._id }
        : { senderId: message.senderId })
    }, {
      $set: {
        deletedAt: new Date(),
        deletedBy: req.user._id,
        text: '',
        imageUrl: '',
        imagePublicId: '',
        reactions: []
      }
    }, { new: true, runValidators: true });
    if (!updated) return res.status(409).json({ error: 'Message changed. Reload and try again.' });
    emitToGroup(groupId, 'group_message_deleted', {
      groupId,
      messageId
    });
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

router.patch('/:groupId', async (req, res, next) => {
  try {
    groupIdSchema.parse(req.params.groupId);
    const input = patchGroupSchema.parse(req.body);
    validateGroupAvatar(input, req.user._id);
    const group = await requireActiveGroup(req.params.groupId, req.user._id);
    const role = assertGroupPermission(group, req.user._id, 'edit');
    if (input.settings || input.visibility !== undefined) {
      assertGroupPermission(group, req.user._id, 'manage');
    }
    const updates = {};
    if (input.name !== undefined) updates.name = input.name;
    if (input.description !== undefined) updates.description = input.description;
    if (input.avatarUrl !== undefined) {
      updates.avatarUrl = input.avatarUrl;
      updates.avatarPublicId = input.avatarPublicId;
    }
    if (input.visibility !== undefined) updates.visibility = input.visibility;
    if (input.settings) {
      for (const [key, value] of Object.entries(input.settings)) updates[`settings.${key}`] = value;
    }
    const permissionFilter = role === 'member'
      ? {
        members: { $elemMatch: { userId: req.user._id, role: 'member' } },
        'settings.memberCanEditGroup': true
      }
      : { members: { $elemMatch: { userId: req.user._id, role: { $in: ['owner', 'admin'] } } } };
    const updated = await Group.findOneAndUpdate({
      _id: group._id,
      deletedAt: null,
      ...permissionFilter
    }, { $set: updates }, { new: true, runValidators: true });
    if (!updated) return res.status(409).json({ error: 'Group settings changed. Reload and try again.' });
    if (input.settings || input.visibility !== undefined) {
      emitToGroup(updated._id, 'group_settings_updated', {
        groupId: String(updated._id),
        settings: updated.settings,
        visibility: updated.visibility
      });
    }
    res.json({ group: await serializeGroup(updated, req.user._id) });
  } catch (error) {
    next(error);
  }
});

router.post('/:groupId/invitations', async (req, res, next) => {
  try {
    groupIdSchema.parse(req.params.groupId);
    const input = invitationSchema.parse(req.body);
    const group = await requireActiveGroup(req.params.groupId, req.user._id);
    const actorRole = assertGroupPermission(group, req.user._id, 'invite');
    const now = new Date();
    await Group.updateOne(
      { _id: group._id, deletedAt: null },
      { $pull: { invitations: { expiresAt: { $lte: now } } } }
    );
    const invitationCapacity = {
      $expr: {
        $and: [
          {
            $lt: [
              {
                $size: {
                  $filter: {
                    input: { $ifNull: ['$invitations', []] },
                    as: 'invite',
                    cond: { $gt: ['$$invite.expiresAt', now] }
                  }
                }
              },
              env.GROUP_MAX_PENDING_INVITATIONS
            ]
          },
          { $lt: [{ $size: '$members' }, env.GROUP_MAX_MEMBERS] }
        ]
      }
    };
    const invitePermission = actorRole === 'member'
      ? {
        members: { $elemMatch: { userId: req.user._id, role: 'member' } },
        'settings.memberCanInvite': true
      }
      : {
        members: { $elemMatch: { userId: req.user._id, role: { $in: ['owner', 'admin'] } } }
      };

    if (input.type === 'direct') {
      if (String(req.user._id) === input.userId) {
        return res.status(400).json({ error: 'You cannot invite yourself.' });
      }
      if (isGroupMember(group, input.userId)) {
        return res.status(409).json({ error: 'This user is already a group member.' });
      }
      const target = await User.findById(input.userId).select('_id');
      if (!target) return res.status(404).json({ error: 'User not found.' });
      await ensureGroupMembersNotBlocked(group, input.userId);
      const invitation = {
        invitedBy: req.user._id,
        invitedUserId: input.userId,
        expiresAt: inviteExpiry(now)
      };
      const updated = await Group.findOneAndUpdate({
        _id: group._id,
        deletedAt: null,
        ...invitePermission,
        'members.userId': { $ne: input.userId },
        invitations: { $not: { $elemMatch: { invitedUserId: input.userId, expiresAt: { $gt: now } } } },
        ...invitationCapacity
      }, { $push: { invitations: invitation } }, { new: true, runValidators: true });
      if (!updated) return res.status(409).json({ error: 'The user is already a member, has a pending invitation, or the invitation limit was reached.' });
      const created = updated.invitations.find((invite) => (
        String(invite.invitedUserId) === input.userId
        && invite.expiresAt > now
      ));
        emitToUser(input.userId, 'group_invitation_received', {
          invitationId: String(created._id),
          groupId: String(group._id),
          groupName: group.name,
          invitedBy: String(req.user._id),
          expiresAt: created.expiresAt
        });
      return res.status(201).json({
        invitation: {
          id: String(created._id),
          groupId: String(group._id),
          invitedUserId: input.userId,
          expiresAt: created.expiresAt
        }
      });
    }

    if (group.visibility !== 'invite') {
      return res.status(403).json({ error: 'Enable invitation links in group settings first.' });
    }
    if (input.type === 'link') assertGroupPermission(group, req.user._id, 'createLink');
    const token = randomBytes(32).toString('base64url');
    const invitation = {
      invitedBy: req.user._id,
      tokenHash: inviteTokenHash(token),
      expiresAt: inviteExpiry(now)
    };
    const updated = await Group.findOneAndUpdate({
      _id: group._id,
      deletedAt: null,
      visibility: 'invite',
      ...invitePermission,
      ...invitationCapacity
    }, { $push: { invitations: invitation } }, { new: true, runValidators: true });
    if (!updated) return res.status(409).json({ error: 'The group invitation limit was reached. Reload and try again.' });
    return res.status(201).json({
      invitationLink: `/groups/join/${token}`,
      expiresAt: invitation.expiresAt
    });
  } catch (error) {
    next(error);
  }
});

router.post('/invitations/:invitationId/accept', async (req, res, next) => {
  try {
    const { invitationId } = z.object({ invitationId: z.string().regex(objectIdPattern) }).parse(req.params);
    const now = new Date();
    const inviteGroup = await Group.findOne({
      invitations: {
        $elemMatch: {
          _id: invitationId,
          invitedUserId: req.user._id,
          expiresAt: { $gt: now }
        }
      },
      deletedAt: null
    });
    if (!inviteGroup) return res.status(404).json({ error: 'Invitation not found or expired.' });
    await ensureGroupMembersNotBlocked(inviteGroup, req.user._id);
    const group = await Group.findOneAndUpdate({
      invitations: {
        $elemMatch: {
          _id: invitationId,
          invitedUserId: req.user._id,
          expiresAt: { $gt: now }
        }
      },
      deletedAt: null,
      'members.userId': { $ne: req.user._id },
      $expr: { $lt: [{ $size: '$members' }, env.GROUP_MAX_MEMBERS] }
    }, {
      $push: { members: { userId: req.user._id, role: 'member', joinedAt: now } },
      $pull: { invitations: { _id: invitationId } }
    }, { new: true, runValidators: true });
    if (!group) {
      const existing = await Group.findOne({
        'invitations._id': invitationId,
        'invitations.invitedUserId': req.user._id,
        deletedAt: null
      });
      if (!existing) return res.status(404).json({ error: 'Invitation not found or expired.' });
      if (isGroupMember(existing, req.user._id)) {
        return res.status(409).json({ error: 'You are already a group member.' });
      }
      if (existing.invitations.find((invite) => String(invite._id) === invitationId)?.expiresAt <= now) {
        return res.status(410).json({ error: 'This invitation has expired.' });
      }
      return res.status(409).json({ error: 'This group is full.' });
    }
    emitToGroup(group._id, 'group_member_joined', {
      groupId: String(group._id),
      userId: String(req.user._id)
    });
    res.json({ group: await serializeGroup(group, req.user._id) });
  } catch (error) {
    next(error);
  }
});

router.post('/invitations/:invitationId/decline', async (req, res, next) => {
  try {
    const { invitationId } = z.object({ invitationId: z.string().regex(objectIdPattern) }).parse(req.params);
    const result = await Group.updateOne({
      invitations: { $elemMatch: { _id: invitationId, invitedUserId: req.user._id } },
      deletedAt: null
    }, { $pull: { invitations: { _id: invitationId, invitedUserId: req.user._id } } });
    if (!result.modifiedCount) return res.status(404).json({ error: 'Invitation not found.' });
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

router.delete('/:groupId/invitations/:invitationId', async (req, res, next) => {
  try {
    const groupId = groupIdSchema.parse(req.params.groupId);
    const { invitationId } = z.object({ invitationId: z.string().regex(objectIdPattern) }).parse(req.params);
    const group = await requireActiveGroup(groupId, req.user._id);
    const role = groupMemberRole(group, req.user._id);
    const invitation = group.invitations.find((item) => String(item._id) === invitationId);
    if (!invitation) return res.status(404).json({ error: 'Invitation not found.' });
    if (role !== 'owner' && role !== 'admin' && String(invitation.invitedBy) !== String(req.user._id)) {
      return res.status(403).json({ error: 'You cannot revoke this invitation.' });
    }
    const permissionFilter = role === 'owner' || role === 'admin'
      ? { members: { $elemMatch: { userId: req.user._id, role: { $in: ['owner', 'admin'] } } } }
      : {};
    const invitedByFilter = role === 'owner' || role === 'admin'
      ? {}
      : { invitedBy: req.user._id };
    const result = await Group.updateOne({
      _id: group._id,
      deletedAt: null,
      invitations: { $elemMatch: { _id: invitationId, invitedBy: invitation.invitedBy, ...invitedByFilter } },
      ...permissionFilter
    }, { $pull: { invitations: { _id: invitationId, invitedBy: invitation.invitedBy } } });
    if (!result.modifiedCount) return res.status(409).json({ error: 'Invitation changed. Reload and try again.' });
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

router.post('/join/:token', async (req, res, next) => {
  try {
    const token = z.string().min(32).max(128).regex(/^[A-Za-z0-9_-]+$/).parse(req.params.token);
    const tokenHash = inviteTokenHash(token);
    const now = new Date();
    const inviteGroup = await Group.findOne({
      invitations: { $elemMatch: { tokenHash, expiresAt: { $gt: now } } },
      deletedAt: null,
      visibility: 'invite'
    }).select('+invitations.tokenHash');
    if (!inviteGroup) return res.status(404).json({ error: 'Invitation link is invalid or expired.' });
    if (isGroupMember(inviteGroup, req.user._id)) {
      return res.status(409).json({ error: 'You are already a group member.' });
    }
    await ensureGroupMembersNotBlocked(inviteGroup, req.user._id);
    const group = await Group.findOneAndUpdate({
      invitations: { $elemMatch: { tokenHash, expiresAt: { $gt: now } } },
      deletedAt: null,
      visibility: 'invite',
      'members.userId': { $ne: req.user._id },
      $expr: { $lt: [{ $size: '$members' }, env.GROUP_MAX_MEMBERS] }
    }, {
      $push: { members: { userId: req.user._id, role: 'member', joinedAt: now } },
      $pull: { invitations: { tokenHash } }
    }, { new: true, runValidators: true });
    if (!group) {
      const existing = await Group.findOne({ 'invitations.tokenHash': tokenHash, deletedAt: null })
        .select('+invitations.tokenHash');
      if (!existing) return res.status(404).json({ error: 'Invitation link is invalid or expired.' });
      if (isGroupMember(existing, req.user._id)) {
        return res.status(409).json({ error: 'You are already a group member.' });
      }
      const invitation = existing.invitations.find((item) => item.tokenHash === tokenHash);
      if (!invitation || invitation.expiresAt <= now) {
        return res.status(410).json({ error: 'This invitation link has expired.' });
      }
      return res.status(409).json({ error: 'This group is full.' });
    }
    emitToGroup(group._id, 'group_member_joined', {
      groupId: String(group._id),
      userId: String(req.user._id)
    });
    res.json({ group: await serializeGroup(group, req.user._id) });
  } catch (error) {
    next(error);
  }
});

router.patch('/:groupId/members/:userId', async (req, res, next) => {
  try {
    const groupId = groupIdSchema.parse(req.params.groupId);
    const userId = groupIdSchema.parse(req.params.userId);
    const { role } = roleSchema.parse(req.body);
    const group = await requireActiveGroup(groupId, req.user._id);
    const actorRole = assertGroupPermission(group, req.user._id, 'manage');
    const targetRole = groupMemberRole(group, userId);
    if (!targetRole) return res.status(404).json({ error: 'Group member not found.' });
    if (targetRole === 'owner' || (actorRole === 'admin' && targetRole === 'admin')) {
      return res.status(403).json({ error: 'You cannot change this member’s role.' });
    }
    if (actorRole !== 'owner' && role === 'admin') {
      return res.status(403).json({ error: 'Only the group owner can appoint administrators.' });
    }
    const updated = await Group.findOneAndUpdate({
      _id: group._id,
      deletedAt: null,
      $and: [
        { members: { $elemMatch: { userId, role: targetRole } } },
        actorRole === 'owner'
          ? { ownerId: req.user._id }
          : { members: { $elemMatch: { userId: req.user._id, role: 'admin' } } }
      ]
    }, { $set: { 'members.$.role': role } }, { new: true, runValidators: true });
    if (!updated) return res.status(409).json({ error: 'Group membership changed. Reload and try again.' });
    emitToGroup(group._id, 'group_member_role_updated', {
      groupId: String(group._id),
      userId,
      role
    });

    res.json({ group: await serializeGroup(updated, req.user._id) });
  } catch (error) {
    next(error);
  }
});

router.patch('/:groupId/read', async (req, res, next) => {
  try {
    const groupId = groupIdSchema.parse(req.params.groupId);
    const group = await requireActiveGroup(groupId, req.user._id);
    const readAt = new Date();
    const updated = await Group.findOneAndUpdate({
      _id: group._id,
      deletedAt: null,
      'members.userId': req.user._id
    }, {
      $max: { 'members.$.lastReadAt': readAt }
    }, { new: true, runValidators: true });
    if (!updated) return res.status(409).json({ error: 'Group membership changed. Reload and try again.' });
    res.json({ readAt, unreadCount: 0 });
  } catch (error) {
    next(error);
  }
});

router.post('/:groupId/transfer-ownership', async (req, res, next) => {
  try {
    const groupId = groupIdSchema.parse(req.params.groupId);
    const { userId } = z.object({ userId: groupIdSchema }).strict().parse(req.body);
    const group = await requireActiveGroup(groupId, req.user._id);
    assertGroupPermission(group, req.user._id, 'owner');
    const newOwner = group.members.find((member) => String(member.userId) === userId);
    if (!newOwner) return res.status(404).json({ error: 'Group member not found.' });
    if (userId === String(req.user._id)) {
      return res.status(400).json({ error: 'Choose a different member to transfer ownership to.' });
    }
    const updated = await Group.findOneAndUpdate({
      _id: group._id,
      deletedAt: null,
      ownerId: req.user._id,
      members: { $all: [
        { $elemMatch: { userId: req.user._id, role: 'owner' } },
        { $elemMatch: { userId, role: newOwner.role } }
      ] }
    }, {
      $set: {
        ownerId: userId,
        'members.$[previousOwner].role': 'admin',
        'members.$[newOwner].role': 'owner'
      }
    }, {
      new: true,
      runValidators: true,
      arrayFilters: [
        { 'previousOwner.userId': req.user._id },
        { 'newOwner.userId': userId }
      ]
    });
    if (!updated) return res.status(409).json({ error: 'Group ownership changed. Reload and try again.' });
    emitToGroup(group._id, 'group_owner_transferred', {
      groupId: String(group._id),
      previousOwnerId: String(req.user._id),
      ownerId: userId
    });
    res.json({ group: await serializeGroup(updated, req.user._id) });
  } catch (error) {
    next(error);
  }
});

router.delete('/:groupId/members/:userId', async (req, res, next) => {
  try {
    const groupId = groupIdSchema.parse(req.params.groupId);
    const userId = groupIdSchema.parse(req.params.userId);
    const group = await requireActiveGroup(groupId, req.user._id);
    const actorRole = assertGroupPermission(group, req.user._id, 'manage');
    const targetRole = groupMemberRole(group, userId);
    if (!targetRole) return res.status(404).json({ error: 'Group member not found.' });
    if (targetRole === 'owner' || (actorRole === 'admin' && targetRole === 'admin')) {
      return res.status(403).json({ error: 'You cannot remove this member.' });
    }
    const targetFilter = actorRole === 'owner'
      ? { userId, role: targetRole }
      : { userId, role: 'member' };
    const result = await Group.updateOne({
      _id: group._id,
      deletedAt: null,
      $and: [
        { members: { $elemMatch: targetFilter } },
        actorRole === 'owner'
          ? { ownerId: req.user._id }
          : { members: { $elemMatch: { userId: req.user._id, role: 'admin' } } }
      ]
    }, {
      $pull: {
        members: targetFilter,
        invitations: { invitedUserId: userId }
      }
    });
    if (!result.modifiedCount) return res.status(409).json({ error: 'Group membership changed. Reload and try again.' });
    await closeGroupStudySessions(group._id, userId);
    await removeUserFromGroupSockets(group._id, userId);
    emitToGroup(group._id, 'group_member_removed', { groupId: String(group._id), userId });
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

router.post('/:groupId/leave', async (req, res, next) => {
  try {
    const groupId = groupIdSchema.parse(req.params.groupId);
    const group = await requireActiveGroup(groupId, req.user._id);
    if (groupMemberRole(group, req.user._id) === 'owner') {
      return res.status(409).json({ error: 'Transfer ownership or delete the group before leaving.' });
    }
    const result = await Group.updateOne({
      _id: group._id,
      deletedAt: null,
      members: { $elemMatch: { userId: req.user._id, role: { $ne: 'owner' } } }
    }, {
      $pull: {
        members: { userId: req.user._id },
        invitations: { invitedUserId: req.user._id }
      }
    });
    if (!result.modifiedCount) return res.status(409).json({ error: 'Group membership changed. Reload and try again.' });
    await closeGroupStudySessions(group._id, req.user._id);
    await removeUserFromGroupSockets(group._id, req.user._id);
    emitToGroup(group._id, 'group_member_left', { groupId: String(group._id), userId: String(req.user._id) });
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

router.patch('/:groupId/me', async (req, res, next) => {
  try {
    const groupId = groupIdSchema.parse(req.params.groupId);
    const input = memberPreferencesSchema.parse(req.body);
    const group = await requireActiveGroup(groupId, req.user._id);
    const updates = {};
    if (input.studyActivityVisible !== undefined) updates['members.$.studyActivityVisible'] = input.studyActivityVisible;
    if (input.notificationLevel !== undefined) updates['members.$.notificationLevel'] = input.notificationLevel;
    const updated = await Group.findOneAndUpdate({
      _id: group._id,
      deletedAt: null,
      'members.userId': req.user._id
    }, { $set: updates }, { new: true, runValidators: true });
    const member = updated?.members.find((item) => String(item.userId) === String(req.user._id));
    if (!member) return res.status(409).json({ error: 'Group membership changed. Reload and try again.' });
    if (input.studyActivityVisible !== undefined) {
      const activeSession = await StudySession.findOne({
        userId: req.user._id,
        groupId: group._id,
        status: 'active'
      }).select('topic');
      if (activeSession) {
        await broadcastGroupStudyActivity(
          group._id,
          req.user._id,
          input.studyActivityVisible,
          activeSession.topic
        );
      }
    }
    res.json({
      member: {
        studyActivityVisible: member.studyActivityVisible,
        notificationLevel: member.notificationLevel
      }
    });
  } catch (error) {
    next(error);
  }
});

router.delete('/:groupId', async (req, res, next) => {
  try {
    const groupId = groupIdSchema.parse(req.params.groupId);
    const group = await requireActiveGroup(groupId, req.user._id);
    assertGroupPermission(group, req.user._id, 'owner');
    const result = await Group.updateOne({
      _id: group._id,
      deletedAt: null,
      ownerId: req.user._id
    }, {
      $set: {
        deletedAt: new Date(),
        deletedBy: req.user._id,
        invitations: []
      }
    });
    if (!result.modifiedCount) return res.status(409).json({ error: 'Group state changed. Reload and try again.' });
    await closeGroupStudySessions(group._id);
    await removeGroupSockets(group);
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

export default router;
