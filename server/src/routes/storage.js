import { Router } from 'express';
import { z } from 'zod';
import { authenticate } from '../middleware/auth.js';
import { Conversation } from '../models/Conversation.js';
import { Message } from '../models/Message.js';
import { User } from '../models/User.js';
import { UserPreferences } from '../models/UserPreferences.js';
import { assertConversationAccess } from '../services/conversation.js';
import { deleteUserImage, listUserImages } from '../services/cloudinary.js';
import { refreshConversationLatest } from '../services/messages.js';
import { getMessageHistoryCutoff, isMessageVisibleToUser, visibleMessagesFilter } from '../services/messageVisibility.js';
import { emitToConversation } from '../sockets/index.js';

const router = Router();
const objectIdPattern = /^[a-f\d]{24}$/i;
const assetSchema = z.object({ publicId: z.string().min(1).max(200) }).strict();
router.use(authenticate);

async function findImageReferences(resources, userId) {
  if (!resources.length) return { messages: [], profileIds: new Set(), wallpaperIds: new Set() };
  const publicIds = resources.map((resource) => resource.public_id);
  const urls = resources.map((resource) => resource.secure_url).filter(Boolean);
  const [messages, users, preferences] = await Promise.all([
    Message.find({ imagePublicId: { $in: publicIds }, type: 'image', deletedForBothAt: null })
      .select('_id conversationId senderId imagePublicId createdAt')
      .lean(),
    User.find({
      $or: [
        { profilePicturePublicId: { $in: publicIds } },
        { profilePicture: { $in: urls } }
      ]
    }).select('profilePicturePublicId profilePicture').lean(),
    UserPreferences.find({ 'chat.wallpaper.customImageUrl': { $in: urls } })
      .select('chat.wallpaper.customImageUrl')
      .lean()
  ]);
  const profileIds = new Set();
  for (const user of users) {
    if (user.profilePicturePublicId) profileIds.add(user.profilePicturePublicId);
    const match = resources.find((resource) => resource.secure_url === user.profilePicture);
    if (match) profileIds.add(match.public_id);
  }
  const wallpaperIds = new Set();
  for (const preference of preferences) {
    const url = preference.chat?.wallpaper?.customImageUrl;
    const match = resources.find((resource) => resource.secure_url === url);
    if (match) wallpaperIds.add(match.public_id);
  }
  const userMessages = messages.filter((message) => String(message.senderId) === String(userId));
  return { messages: userMessages, profileIds, wallpaperIds };
}

router.get('/me', async (req, res, next) => {
  try {
    const resources = await listUserImages(req.user._id);
    const { messages, profileIds, wallpaperIds } = await findImageReferences(resources, req.user._id);
    const messagesByAsset = new Map();
    for (const message of messages) {
      const current = messagesByAsset.get(message.imagePublicId) ?? [];
      current.push({
        id: String(message._id),
        conversationId: String(message.conversationId),
        createdAt: message.createdAt,
        canDeleteMessage: true
      });
      messagesByAsset.set(message.imagePublicId, current);
    }

    const visibleConversations = await Conversation.find({ participants: req.user._id })
      .select('_id participants historyCutoffs bothHistoryCutoff');
    const visibleFilters = visibleConversations.map((conversation) => {
      const cutoff = getMessageHistoryCutoff(conversation, req.user._id);
      return {
        ...visibleMessagesFilter(conversation, req.user._id),
        type: 'image',
        ...(cutoff ? { createdAt: { $gt: cutoff } } : {})
      };
    });
    const visibleMessages = visibleFilters.length
      ? await Message.find({ $or: visibleFilters, imagePublicId: { $in: resources.map((item) => item.public_id) } })
        .select('_id imagePublicId')
        .lean()
      : [];
    const visibleByAsset = new Map();
    for (const message of visibleMessages) {
      const current = visibleByAsset.get(message.imagePublicId) ?? new Set();
      current.add(String(message._id));
      visibleByAsset.set(message.imagePublicId, current);
    }

    const allRefs = await Message.find({
      imagePublicId: { $in: resources.map((item) => item.public_id) },
      type: 'image',
      deletedForBothAt: null
    }).select('imagePublicId').lean();
    const refCounts = new Map();
    for (const message of allRefs) {
      refCounts.set(message.imagePublicId, (refCounts.get(message.imagePublicId) ?? 0) + 1);
    }

    const images = resources.map((resource) => {
      const refs = messagesByAsset.get(resource.public_id) ?? [];
      const visibleIds = visibleByAsset.get(resource.public_id) ?? new Set();
      const visibleOwnMessages = refs.filter((message) => visibleIds.has(message.id));
      const isProfile = profileIds.has(resource.public_id);
      const isWallpaper = wallpaperIds.has(resource.public_id);
      const referenceCount = refCounts.get(resource.public_id) ?? 0;
      return {
        publicId: resource.public_id,
        url: resource.secure_url,
        format: resource.format,
        bytes: Number.isFinite(resource.bytes) ? resource.bytes : null,
        createdAt: resource.created_at,
        large: Number.isFinite(resource.bytes) && resource.bytes >= 5 * 1024 * 1024,
        messageReferences: visibleOwnMessages,
        canDeleteAsset: referenceCount === 0 && !isProfile && !isWallpaper,
        protectedByProfile: isProfile,
        protectedByWallpaper: isWallpaper
      };
    });
    return res.json({
      images,
      totals: {
        imageCount: images.length,
        imageBytes: images.every((image) => image.bytes !== null)
          ? images.reduce((total, image) => total + image.bytes, 0)
          : null
      },
      unavailableTypes: ['videos', 'audio', 'documents'],
      cloudinaryAccountQuotaAvailable: false
    });
  } catch (error) {
    return next(error);
  }
});

router.delete('/assets', async (req, res, next) => {
  try {
    const { publicId } = assetSchema.parse(req.body);
    const ownerPrefix = `twotalk/user_${String(req.user._id)}/`;
    if (!publicId.startsWith(ownerPrefix)) {
      return res.status(403).json({ error: 'Image is not owned by this account.' });
    }

    const resources = await listUserImages(req.user._id);
    const resource = resources.find((item) => item.public_id === publicId);
    if (!resource) return res.status(404).json({ error: 'Image not found.' });
    const { messages, profileIds, wallpaperIds } = await findImageReferences([resource], req.user._id);
    const references = await Message.exists({
      imagePublicId: publicId,
      type: 'image',
      deletedForBothAt: null
    });
    if (references || profileIds.has(publicId) || wallpaperIds.has(publicId)) {
      return res.status(409).json({ error: 'This image is still used by a conversation, profile, or wallpaper.' });
    }
    await deleteUserImage(publicId, req.user._id);
    return res.json({ deleted: true });
  } catch (error) {
    if (error?.name === 'ZodError') return res.status(400).json({ error: 'Invalid image identifier.' });
    return next(error);
  }
});

router.delete('/messages/:messageId', async (req, res, next) => {
  try {
    if (!objectIdPattern.test(req.params.messageId)) {
      return res.status(400).json({ error: 'Invalid message ID.' });
    }
    const target = await Message.findById(req.params.messageId)
      .select('_id conversationId senderId type imagePublicId imageUrl deletedForBothAt');
    if (!target || target.type !== 'image' || target.deletedForBothAt) {
      return res.status(404).json({ error: 'Image message not found.' });
    }
    if (String(target.senderId) !== String(req.user._id)) {
      return res.status(403).json({ error: 'You can only remove images you uploaded.' });
    }
    const ownerPrefix = `twotalk/user_${String(req.user._id)}/`;
    if (typeof target.imagePublicId !== 'string' || !target.imagePublicId.startsWith(ownerPrefix)) {
      return res.status(403).json({ error: 'Image is not owned by this account.' });
    }
    const conversation = await assertConversationAccess(target.conversationId, req.user._id);
    const visibleMessage = await Message.findOne({
      ...visibleMessagesFilter(conversation, req.user._id),
      _id: target._id,
      senderId: req.user._id,
      type: 'image'
    }).select('_id');
    if (!visibleMessage) return res.status(404).json({ error: 'Image message not found.' });

    const deletedAt = new Date();
    const deleted = await Message.findOneAndUpdate({
      ...visibleMessagesFilter(conversation, req.user._id),
      _id: target._id,
      senderId: req.user._id,
      type: 'image',
      deletedForBothAt: null
    }, { $set: { deletedForBothAt: deletedAt } }, { new: true })
      .select('_id conversationId senderId status');
    if (!deleted) return res.status(404).json({ error: 'Image message not found.' });

    await refreshConversationLatest(conversation._id, deleted._id);
    emitToConversation(conversation, 'message_deleted_for_both', {
      conversationId: String(conversation._id),
      messageId: String(deleted._id),
      senderId: String(deleted.senderId),
      status: deleted.status
    });

    let assetDeleted = false;
    let cleanup = 'referenced_elsewhere';
    const [remainingMessage, profile, wallpaper] = await Promise.all([
      Message.exists({
        imagePublicId: target.imagePublicId,
        type: 'image',
        deletedForBothAt: null
      }),
      User.exists({
        $or: [
          { profilePicturePublicId: target.imagePublicId },
          { profilePicture: target.imageUrl }
        ]
      }),
      UserPreferences.exists({ 'chat.wallpaper.customImageUrl': target.imageUrl })
    ]);
    if (!remainingMessage && !profile && !wallpaper) {
      try {
        await deleteUserImage(target.imagePublicId, req.user._id);
        assetDeleted = true;
        cleanup = 'deleted';
      } catch {
        cleanup = 'failed';
      }
    }
    return res.json({ messageDeleted: true, assetDeleted, cleanup });
  } catch (error) {
    return next(error);
  }
});

export default router;
