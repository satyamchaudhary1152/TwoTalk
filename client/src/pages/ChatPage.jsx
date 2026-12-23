import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  ArrowDown, ArrowLeft, ArrowUp, Camera, Check, CheckCheck, Headphones, ImagePlus, MessageCircle, Mic, MoreHorizontal,
  Phone, PhoneCall, Plus, Reply, Send, Smile, Video, Wifi, WifiOff, X
} from 'lucide-react';
import toast from 'react-hot-toast';
import Avatar from '../components/Avatar';
import ContactInfoPanel from '../components/ContactInfoPanel';
import ConfirmDialog from '../components/ConfirmDialog';
import ContextMenu, { getMenuPosition } from '../components/ContextMenu';
import ProfilePhotoViewer from '../components/ProfilePhotoViewer';
import SyncPlayPanel from '../components/SyncPlayPanel';
import { useAuth } from '../context/AuthContext';
import { useAuthenticatedApp } from '../context/AuthenticatedAppContext';
import { api } from '../services/api';
import { reconcileConversationHistoryCutoff } from '../utils/conversationHistoryCutoff';
import { createConversationRequestGuard } from '../utils/conversationRequestGuard';
import { matchesSwipeGesture } from '../utils/messageSwipeGesture';
import { shouldSendOnEnter } from '../utils/messageKeyboard';

const QUICK_REACTIONS = ['❤️', '😂', '😍', '👍', '😢', '🔥', '👏'];
const MAX_IMAGE_SIZE_MB = Number(import.meta.env.VITE_MAX_IMAGE_SIZE_MB) || 5;
const EmojiPicker = lazy(() => import('emoji-picker-react'));
const EMOJI_SEQUENCE = /(?:\p{Emoji}\uFE0F?\u20E3|\p{Regional_Indicator}{2}|(?:\p{Extended_Pictographic}(?:\uFE0F|\uFE0E)?\p{Emoji_Modifier}?|\p{Emoji_Presentation})(?:\u200D(?:\p{Extended_Pictographic}(?:\uFE0F|\uFE0E)?\p{Emoji_Modifier}?|\p{Emoji_Presentation}))*)/gu;
const EMOJI_MOTION = {
  '😂': 'emoji-motion-laugh',
  '❤': 'emoji-motion-heart',
  '😍': 'emoji-motion-love',
  '😘': 'emoji-motion-kiss',
  '😮': 'emoji-motion-surprise',
  '😯': 'emoji-motion-surprise',
  '🔥': 'emoji-motion-fire',
  '👍': 'emoji-motion-like',
  '🎉': 'emoji-motion-celebrate',
  '🥳': 'emoji-motion-celebrate'
};

function initials(date) {
  const today = new Date();
  const day = new Date(date);
  const midnight = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const target = new Date(day.getFullYear(), day.getMonth(), day.getDate());
  const difference = Math.round((midnight - target) / 86400000);
  if (difference === 0) return 'Today';
  if (difference === 1) return 'Yesterday';
  return day.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
}

function timeLabel(value) {
  return new Date(value).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function callLogLabel(message) {
  const type = message.callType === 'video' ? 'Video' : 'Audio';
  if (message.callStatus === 'missed') return `Missed ${type.toLowerCase()} call`;
  if (message.callStatus === 'declined') return 'Call declined';
  if (message.callStatus === 'failed') return 'Call failed';
  if (message.callStatus === 'busy') return 'Busy';
  if (message.callStatus === 'unavailable') return 'Offline';
  if (message.callStatus === 'cancelled') return 'Call cancelled';
  const duration = Number(message.durationSeconds) || 0;
  return duration ? `${type} call · ${Math.floor(duration / 60).toString().padStart(2, '0')}:${(duration % 60).toString().padStart(2, '0')}` : `${type} call`;
}

function replyMessageLabel(message) {
  if (!message || message.deleted) return 'This message was deleted';
  if (message.type === 'image') return message.text?.trim() ? `Photo · ${message.text}` : 'Photo';
  if (message.type === 'call') return callLogLabel(message);
  return message.text || 'Message';
}

function emojiMessageClass(text) {
  const content = text.trim();
  const matches = content.match(EMOJI_SEQUENCE);
  if (!matches || content.replace(EMOJI_SEQUENCE, '').replace(/\s/gu, '')) return '';
  return matches.length === 1 ? 'emoji-message-single' : 'emoji-message-multiple';
}

function emojiMotionClass(text, sizeClass, animate) {
  if (!animate) return '';
  if (sizeClass === 'emoji-message-multiple') return 'emoji-motion-multiple';
  const normalized = text.trim().replace(/[\uFE0E\uFE0F]|\p{Emoji_Modifier}/gu, '');
  return EMOJI_MOTION[normalized] ?? 'emoji-motion-default';
}

function summarizeReactions(reactions) {
  const counts = new Map();
  reactions.forEach(({ emoji }) => counts.set(emoji, (counts.get(emoji) ?? 0) + 1));
  return Array.from(counts, ([emoji, count]) => ({ emoji, count }));
}

function sortAndMerge(current, incoming) {
  const next = new Map(current.map((message) => [message._id ?? message.clientMessageId, message]));
  for (const message of incoming) {
    const sameClientId = [...next.entries()].find(([, old]) => old.clientMessageId && old.clientMessageId === message.clientMessageId);
    const previous = sameClientId?.[1];
    if (sameClientId) next.delete(sameClientId[0]);
    next.set(message._id ?? message.clientMessageId, {
      ...message,
      animateEmoji: message.animateEmoji ?? previous?.animateEmoji ?? false
    });
  }
  return [...next.values()].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
}

function renderTextWithLinks(text, linkPreviews) {
  const urlPattern = /https?:\/\/[^\s]+/gi;
  const parts = [];
  let lastIndex = 0;
  for (const match of text.matchAll(urlPattern)) {
    if (match.index > lastIndex) parts.push(text.slice(lastIndex, match.index));
    const rawUrl = match[0].replace(/[),.!?]+$/, '');
    const trailing = match[0].slice(rawUrl.length);
    let hostname = '';
    try { hostname = new URL(rawUrl).hostname; } catch { hostname = ''; }
    parts.push(
      <span key={`${match.index}-${rawUrl}`}>
        <a className="message-link" href={rawUrl} target="_blank" rel="noopener noreferrer">{rawUrl}</a>
        {linkPreviews && hostname && <span className="message-link-preview"><small>LINK PREVIEW</small><strong>{hostname}</strong></span>}
        {trailing}
      </span>
    );
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < text.length) parts.push(text.slice(lastIndex));
  return parts;
}

export default function ChatPage() {
  const { user } = useAuth();
  const {
    conversation,
    conversationLoading,
    conversationError,
    socket,
    connected,
    theme,
    chatPreferences,
    updateLatestMessage,
    refreshConversation,
    markConversationRead,
    callControls,
    syncPlay
  } = useAuthenticatedApp();
  const { conversationId } = useParams();
  const navigate = useNavigate();
  const partner = conversation?.otherUser ?? null;
  const conversationIsValid = String(conversation?._id ?? '') === conversationId;
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState('');
  const [replyTarget, setReplyTarget] = useState(null);
  const [editingMessage, setEditingMessage] = useState(null);
  const [editSaving, setEditSaving] = useState(false);
  const [swipeGesture, setSwipeGesture] = useState(null);
  const [syncPlayOpen, setSyncPlayOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [cursor, setCursor] = useState(null);
  const [partnerTyping, setPartnerTyping] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [attachmentOpen, setAttachmentOpen] = useState(false);
  const [imagePreview, setImagePreview] = useState(null);
  const [imageViewer, setImageViewer] = useState(null);
  const [uploadProgress, setUploadProgress] = useState(null);
  const [photoUser, setPhotoUser] = useState(null);
  const [showScrollDown, setShowScrollDown] = useState(false);
  const [reactionTarget, setReactionTarget] = useState(null);
  const [actionMenu, setActionMenu] = useState(null);
  const [headerMenu, setHeaderMenu] = useState(null);
  const [confirmation, setConfirmation] = useState(null);
  const [conversationConfirmation, setConversationConfirmation] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [conversationDeleting, setConversationDeleting] = useState(false);
  const [contactInfoOpen, setContactInfoOpen] = useState(false);
  const [partnerBlocked, setPartnerBlocked] = useState(false);
  const [blockConfirmation, setBlockConfirmation] = useState(null);
  const [blockBusy, setBlockBusy] = useState(false);
  const [loadedMediaIds, setLoadedMediaIds] = useState(() => new Set());
  const hasDraft = text.length > 0;
  const messagesRef = useRef([]);
  const scrollRef = useRef(null);
  const bottomRef = useRef(null);
  const fileRef = useRef(null);
  const cameraRef = useRef(null);
  const attachmentMenuRef = useRef(null);
  const attachmentButtonRef = useRef(null);
  const imageViewerCloseRef = useRef(null);

  useEffect(() => {
    if (!attachmentOpen) return undefined;
    function dismissAttachmentMenu(event) {
      if (attachmentMenuRef.current?.contains(event.target)) return;
      setAttachmentOpen(false);
    }
    function handleAttachmentKeyDown(event) {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setAttachmentOpen(false);
      attachmentButtonRef.current?.focus();
    }
    document.addEventListener('pointerdown', dismissAttachmentMenu);
    document.addEventListener('keydown', handleAttachmentKeyDown);
    return () => {
      document.removeEventListener('pointerdown', dismissAttachmentMenu);
      document.removeEventListener('keydown', handleAttachmentKeyDown);
    };
  }, [attachmentOpen]);

  useEffect(() => {
    if (!imageViewer) return undefined;
    const previousFocus = document.activeElement;
    imageViewerCloseRef.current?.focus();
    function closeImageViewer(event) {
      if (event.key === 'Escape') setImageViewer(null);
    }
    document.addEventListener('keydown', closeImageViewer);
    return () => {
      document.removeEventListener('keydown', closeImageViewer);
      previousFocus?.focus?.();
    };
  }, [imageViewer]);

  useEffect(() => {
  if (!partner?._id) {
    setPartnerBlocked(false);
    return;
  }

  let active = true;
  setPartnerBlocked(false);

  async function loadBlockStatus() {
    try {
      const { blockedUsers } = await api.get('/blocked-users');

      if (!active) return;

      setPartnerBlocked(
        blockedUsers.some((entry) =>
          String(entry.blockedUserId?._id ?? entry.blockedUserId)
          === String(partner._id)
        )
      );
    } catch (error) {
      if (active) toast.error(`Could not load block status: ${error.message}`);
    }
  }

  loadBlockStatus();

  return () => {
    active = false;
  };
}, [partner?._id]);

  useEffect(() => {
    const closeUpdatedProfile = (event) => {
      const updatedUserId = String(event.detail?.userId ?? '');
      setPhotoUser((current) => (
        current && String(current._id) === updatedUserId ? null : current
      ));
    };
    window.addEventListener('twotalk:profile-updated', closeUpdatedProfile);
    return () => window.removeEventListener('twotalk:profile-updated', closeUpdatedProfile);
  }, []);
  const textRef = useRef(null);
  const pointerGesture = useRef(null);
  const suppressNextClick = useRef(false);
  const previousDraft = useRef('');
  const messageElements = useRef(new Map());
  const pendingMessageNavigation = useRef(null);
  const typingTimer = useRef(null);
  const previousScroll = useRef(null);
  const longPressTimer = useRef(null);
  const longPressTriggered = useRef(false);
  const hiddenMessageIds = useRef(new Set());
  const conversationRequestGuardRef = useRef(null);
  if (!conversationRequestGuardRef.current) {
    conversationRequestGuardRef.current = createConversationRequestGuard(conversationId);
  }
  const historyCutoffRef = useRef({
    conversationId,
    cutoffAt: conversation?.historyCutoffAt ?? null
  });
  historyCutoffRef.current = reconcileConversationHistoryCutoff(
    historyCutoffRef.current,
    conversationId,
    conversation?.historyCutoffAt
  );

  useEffect(() => {
    setSyncPlayOpen(false);
  }, [conversationId]);

  useEffect(() => {
    if (!conversationLoading && !conversationError && (!conversation || !conversationIsValid)) {
      navigate('/', { replace: true });
    }
  }, [conversation, conversationError, conversationIsValid, conversationLoading, navigate]);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    setReplyTarget(null);
    setEditingMessage(null);
    setText('');
    setEmojiOpen(false);
    setAttachmentOpen(false);
    setLoadingOlder(false);
    setHasMore(false);
    setCursor(null);
    previousScroll.current = null;
    pendingMessageNavigation.current = null;
  }, [conversationId]);

  useLayoutEffect(() => {
    conversationRequestGuardRef.current.setConversation(conversationId);
  }, [conversationId]);

  useEffect(() => () => {
    if (imagePreview?.url.startsWith('blob:')) URL.revokeObjectURL(imagePreview.url);
  }, [imagePreview]);

  useEffect(() => () => clearTimeout(longPressTimer.current), []);

  useEffect(() => {
    if (!reactionTarget) return undefined;
    function dismissActionInterface(event) {
      if (event.target.closest('.message-bubble.message-actions-open')) return;
      setReactionTarget(null);
    }
    document.addEventListener('pointerdown', dismissActionInterface);
    return () => document.removeEventListener('pointerdown', dismissActionInterface);
  }, [reactionTarget]);

  useEffect(() => {
    if (!conversationIsValid || !conversation) return undefined;
    let active = true;
    const requestGuard = conversationRequestGuardRef.current;
    const request = requestGuard.capture();
    async function loadInitial() {
      setLoading(true);
      const readPromise = document.visibilityState === 'visible'
        ? markConversationRead(conversationId)
        .then(() => true)
        .catch((error) => {
          if (active && requestGuard.isCurrent(request)) toast.error(error.message);
          return false;
        })
        : Promise.resolve(false);
      try {
        const page = await api.get(`/conversations/${conversationId}/messages?limit=40`);
        if (!active || !requestGuard.isCurrent(request)) return;
        setMessages(page.messages.filter((message) => (
          !hiddenMessageIds.current.has(message._id)
          && (!historyCutoffRef.current.cutoffAt || new Date(message.createdAt) > new Date(historyCutoffRef.current.cutoffAt))
        )));
        setHasMore(page.hasMore);
        setCursor(page.nextCursor);
        const markedRead = await readPromise;
        if (active && requestGuard.isCurrent(request) && markedRead) {
          setMessages((list) => list.map((message) => message.senderId !== user._id
            ? { ...message, status: 'read' }
            : message));
        }
      } catch (error) {
        if (active && requestGuard.isCurrent(request)) toast.error(error.message);
      } finally {
        if (active && requestGuard.isCurrent(request)) setLoading(false);
      }
    }
    loadInitial();
    return () => { active = false; };
  }, [conversation?._id, conversationId, conversationIsValid, markConversationRead, user._id]);

  useEffect(() => {
    if (!socket || !conversationIsValid) return undefined;
    const connection = socket;
    const onDisconnect = () => {
      setMessages((list) => list.map((message) => message.pending ? { ...message, pending: false, failed: true } : message));
    };
    const onReceiveMessage = (message) => {
      if (String(message.conversationId) !== conversationId) return;
      if (message._id && hiddenMessageIds.current.has(message._id)) return;
      if (historyCutoffRef.current.cutoffAt && new Date(message.createdAt) <= new Date(historyCutoffRef.current.cutoffAt)) return;
      const currentMessages = messagesRef.current;
      setMessages((list) => sortAndMerge(list, [{ ...message, animateEmoji: true }]));
      if (message.senderId !== user._id) {
        if (document.visibilityState === 'visible' && currentMessages.length && scrollRef.current) {
          const element = scrollRef.current;
          if (element.scrollHeight - element.scrollTop - element.clientHeight < 180) {
            requestAnimationFrame(() => bottomRef.current?.scrollIntoView({ behavior: 'smooth' }));
          }
        }
      } else {
        requestAnimationFrame(() => bottomRef.current?.scrollIntoView({ behavior: 'smooth' }));
      }
    };
    const onMessageSent = (message) => {
      if (String(message.conversationId) !== conversationId) return;
      if (message._id && hiddenMessageIds.current.has(message._id)) return;
      if (historyCutoffRef.current.cutoffAt && new Date(message.createdAt) <= new Date(historyCutoffRef.current.cutoffAt)) return;
      setMessages((list) => sortAndMerge(list, [{
        ...message,
        animateEmoji: Boolean(emojiMessageClass(message.text))
      }]));
    };
    const onMessageDelivered = ({ messageId, status }) => {
      setMessages((list) => list.map((message) => message._id === messageId ? { ...message, status } : message));
    };
    const onMessageRead = ({ conversationId: eventConversationId, messageId, status }) => {
      if (String(eventConversationId) !== conversationId) return;
      setMessages((list) => list.map((message) => message._id === messageId ? { ...message, status } : message));
    };
    const onConversationRead = ({ conversationId: eventConversationId, readerId }) => {
      if (String(eventConversationId) !== conversationId) return;
      setMessages((list) => list.map((message) => message.senderId !== readerId
        ? { ...message, status: 'read' }
        : message));
    };
    const onMessageReaction = (updated) => {
      if (String(updated.conversationId) !== conversationId) return;
      setMessages((list) => sortAndMerge(list, [updated]));
    };
    const onMessageEdited = (updated) => {
      if (String(updated.conversationId) !== conversationId) return;
      setMessages((list) => list.map((message) => {
        if (message._id === updated._id) return { ...message, ...updated };
        if (String(message.replyTo?._id) === String(updated._id)) {
          return {
            ...message,
            replyTo: { ...message.replyTo, type: updated.type, text: updated.text, deleted: false }
          };
        }
        return message;
      }));
      setReplyTarget((target) => target?._id === updated._id
        ? { ...target, text: updated.text, type: updated.type }
        : target);
    };
    const onCallLog = (message) => {
      if (String(message.conversationId) !== conversationId) return;
      if (historyCutoffRef.current.cutoffAt && new Date(message.createdAt) <= new Date(historyCutoffRef.current.cutoffAt)) return;
      setMessages((list) => sortAndMerge(list, [message]));
    };
    const onMessageHiddenForUser = ({ conversationId: eventConversationId, messageId, userId: affectedUserId }) => {
      if (affectedUserId !== user._id || String(eventConversationId) !== conversationId) return;
      hiddenMessageIds.current.add(messageId);
      setMessages((list) => list
        .map((message) => String(message.replyTo?._id) === String(messageId)
          ? { ...message, replyTo: { ...message.replyTo, deleted: true, text: '' } }
          : message)
        .filter((message) => message._id !== messageId));
      setReplyTarget((target) => String(target?._id) === String(messageId) ? null : target);
    };
    const onMessageDeletedForBoth = ({ conversationId: eventConversationId, messageId }) => {
      if (String(eventConversationId) !== conversationId) return;
      hiddenMessageIds.current.add(messageId);
      setMessages((list) => list
        .map((message) => String(message.replyTo?._id) === String(messageId)
          ? { ...message, replyTo: { ...message.replyTo, deleted: true, text: '' } }
          : message)
        .filter((message) => message._id !== messageId));
      setReplyTarget((target) => String(target?._id) === String(messageId) ? null : target);
      setEditingMessage((target) => target?.id === messageId ? null : target);
    };
    const onConversationHistoryHidden = ({ conversationId: eventConversationId, userId: affectedUserId, cutoffAt }) => {
      if (affectedUserId !== user._id || String(eventConversationId) !== conversationId) return;
      const cutoff = historyCutoffRef.current.cutoffAt && new Date(historyCutoffRef.current.cutoffAt) > new Date(cutoffAt)
        ? historyCutoffRef.current.cutoffAt
        : cutoffAt;
      historyCutoffRef.current = { conversationId, cutoffAt: cutoff };
      setMessages((list) => list.filter((message) => new Date(message.createdAt) > new Date(cutoff)));
    };
    const onConversationHistoryCleared = ({ conversationId: eventConversationId, cutoffAt }) => {
      if (String(eventConversationId) !== conversationId) return;
      const cutoff = historyCutoffRef.current.cutoffAt && new Date(historyCutoffRef.current.cutoffAt) > new Date(cutoffAt)
        ? historyCutoffRef.current.cutoffAt
        : cutoffAt;
      historyCutoffRef.current = { conversationId, cutoffAt: cutoff };
      setMessages((list) => list.filter((message) => new Date(message.createdAt) > new Date(cutoff)));
    };
    const onTypingStart = ({ userId }) => {
      if (userId === partner?._id) setPartnerTyping(true);
    };
    const onTypingStop = ({ userId }) => {
      if (userId === partner?._id) setPartnerTyping(false);
    };

    connection.on('disconnect', onDisconnect);
    connection.on('receive_message', onReceiveMessage);
    connection.on('message_sent', onMessageSent);
    connection.on('message_delivered', onMessageDelivered);
    connection.on('message_read', onMessageRead);
    connection.on('conversation_read', onConversationRead);
    connection.on('message_reaction', onMessageReaction);
    connection.on('message_edited', onMessageEdited);
    connection.on('call:log', onCallLog);
    connection.on('message_hidden_for_user', onMessageHiddenForUser);
    connection.on('message_deleted_for_both', onMessageDeletedForBoth);
    connection.on('conversation_history_hidden', onConversationHistoryHidden);
    connection.on('conversation_history_cleared', onConversationHistoryCleared);
    connection.on('typing_start', onTypingStart);
    connection.on('typing_stop', onTypingStop);
    return () => {
      connection.off('disconnect', onDisconnect);
      connection.off('receive_message', onReceiveMessage);
      connection.off('message_sent', onMessageSent);
      connection.off('message_delivered', onMessageDelivered);
      connection.off('message_read', onMessageRead);
      connection.off('conversation_read', onConversationRead);
      connection.off('message_reaction', onMessageReaction);
      connection.off('message_edited', onMessageEdited);
      connection.off('call:log', onCallLog);
      connection.off('message_hidden_for_user', onMessageHiddenForUser);
      connection.off('message_deleted_for_both', onMessageDeletedForBoth);
      connection.off('conversation_history_hidden', onConversationHistoryHidden);
      connection.off('conversation_history_cleared', onConversationHistoryCleared);
      connection.off('typing_start', onTypingStart);
      connection.off('typing_stop', onTypingStop);
      clearTimeout(typingTimer.current);
    };
  }, [conversationId, conversationIsValid, partner?._id, socket, user._id]);

  useLayoutEffect(() => {
    if (previousScroll.current && scrollRef.current) {
      const { height, top } = previousScroll.current;
      scrollRef.current.scrollTop = top + scrollRef.current.scrollHeight - height;
      previousScroll.current = null;
    }
    const targetId = pendingMessageNavigation.current;
    const target = targetId ? messageElements.current.get(targetId) : null;
    if (target) {
      pendingMessageNavigation.current = null;
      target.scrollIntoView({
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
        block: 'center'
      });
    }
  }, [messages]);

  useEffect(() => {
    if (!loading) bottomRef.current?.scrollIntoView();
  }, [loading]);

  const lastSeen = useMemo(() => {
    if (partner?.isOnline === null && partner?.lastSeen === null) return 'Presence unavailable';
    if (!partner?.lastSeen) return 'Offline';
    const date = new Date(partner.lastSeen);
    return `Last seen ${date.toLocaleDateString([], { month: 'short', day: 'numeric' })} at ${timeLabel(date)}`;
  }, [partner?.lastSeen]);

  async function loadOlder() {
    if (!hasMore || loadingOlder || !cursor || !conversationId) return;
    const requestGuard = conversationRequestGuardRef.current;
    const request = requestGuard.capture();
    setLoadingOlder(true);
    try {
      if (scrollRef.current) previousScroll.current = {
        height: scrollRef.current.scrollHeight,
        top: scrollRef.current.scrollTop
      };
      const page = await api.get(`/conversations/${conversationId}/messages?limit=40&before=${encodeURIComponent(cursor)}`);
      if (!requestGuard.isCurrent(request)) return;
      setMessages((list) => sortAndMerge(list, page.messages.filter((message) => (
        !hiddenMessageIds.current.has(message._id)
        && (!historyCutoffRef.current.cutoffAt || new Date(message.createdAt) > new Date(historyCutoffRef.current.cutoffAt))
      ))));
      setHasMore(page.hasMore);
      setCursor(page.nextCursor);
    } catch (error) {
      if (requestGuard.isCurrent(request)) {
        previousScroll.current = null;
        toast.error(error.message);
      }
    } finally {
      if (requestGuard.isCurrent(request)) setLoadingOlder(false);
    }
  }

  async function navigateToOriginal(messageId) {
    const requestGuard = conversationRequestGuardRef.current;
    const request = requestGuard.capture();
    const loadedElement = messageElements.current.get(messageId);
    if (loadedElement) {
      loadedElement.scrollIntoView({
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
        block: 'center'
      });
      return;
    }
    if (messagesRef.current.some((message) => message._id === messageId)) {
      pendingMessageNavigation.current = messageId;
      requestAnimationFrame(() => {
        const target = messageElements.current.get(messageId);
        if (target) {
          pendingMessageNavigation.current = null;
          target.scrollIntoView({
            behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
            block: 'center'
          });
        }
      });
      return;
    }

    let nextCursor = cursor;
    let more = hasMore;
    const olderMessages = [];
    try {
      while (more && nextCursor
        && !messagesRef.current.some((message) => message._id === messageId)
        && !olderMessages.some((message) => message._id === messageId)) {
        const page = await api.get(`/conversations/${conversationId}/messages?limit=40&before=${encodeURIComponent(nextCursor)}`);
        if (!requestGuard.isCurrent(request)) return;
        olderMessages.push(...page.messages.filter((message) => (
          !hiddenMessageIds.current.has(message._id)
          && (!historyCutoffRef.current.cutoffAt || new Date(message.createdAt) > new Date(historyCutoffRef.current.cutoffAt))
        )));
        nextCursor = page.nextCursor;
        more = page.hasMore;
      }
      setCursor(nextCursor);
      setHasMore(more);
      if (!messagesRef.current.some((message) => message._id === messageId)
        && !olderMessages.some((message) => message._id === messageId)) {
        toast('That original message is no longer available.');
        return;
      }
      pendingMessageNavigation.current = messageId;
      setMessages((list) => sortAndMerge(list, olderMessages));
    } catch (error) {
      if (requestGuard.isCurrent(request)) toast.error(error.message);
    }
  }

  function handleScroll() {
    const element = scrollRef.current;
    if (!element) return;
    setShowScrollDown(element.scrollHeight - element.scrollTop - element.clientHeight > 280);
    if (element.scrollTop < 80 && hasMore && !loadingOlder) loadOlder();
  }

  function updateTyping(value) {
    setText(value);
    if (!socket) return;
    if (value.trim()) {
      socket.emit('typing_start');
      clearTimeout(typingTimer.current);
      typingTimer.current = setTimeout(() => socket.emit('typing_stop'), 1400);
    } else {
      clearTimeout(typingTimer.current);
      socket.emit('typing_stop');
    }
  }

  function chooseReplyTarget(message) {
    if (!message?._id || message.pending || message.type === 'call') return;
    setEditingMessage(null);
    updateTyping('');
    setReplyTarget(message);
    textRef.current?.focus({ preventScroll: true });
  }

  function beginEdit(message) {
    if (!message?._id || message.senderId !== user._id || message.type !== 'text' || message.deletedForBothAt) return;
    previousDraft.current = text;
    setReplyTarget(null);
    setEditingMessage({ id: message._id });
    setText(message.text);
    setActionMenu(null);
    requestAnimationFrame(() => {
      if (textRef.current) {
        textRef.current.style.height = 'auto';
        textRef.current.style.height = `${Math.min(textRef.current.scrollHeight, 132)}px`;
        textRef.current.focus({ preventScroll: true });
        textRef.current.setSelectionRange(message.text.length, message.text.length);
      }
    });
  }

  function cancelEdit() {
    setEditingMessage(null);
    setReplyTarget(null);
    updateTyping(previousDraft.current);
    previousDraft.current = '';
    if (textRef.current) textRef.current.style.height = 'auto';
  }

  async function saveEditedMessage(event) {
    event?.preventDefault();
    if (!editingMessage || editSaving || !text.trim() || !connected) return;
    setEditSaving(true);
    try {
      const { message: updated } = await api.patch(`/messages/${editingMessage.id}`, { text: text.trim() });
      setMessages((list) => list.map((message) => {
        if (message._id === updated._id) return { ...message, ...updated };
        if (String(message.replyTo?._id) === String(updated._id)) {
          return {
            ...message,
            replyTo: { ...message.replyTo, type: updated.type, text: updated.text, deleted: false }
          };
        }
        return message;
      }));
      setEditingMessage(null);
      setText('');
      previousDraft.current = '';
      socket?.emit('typing_stop');
      clearTimeout(typingTimer.current);
      textRef.current?.focus({ preventScroll: true });
      if (textRef.current) textRef.current.style.height = 'auto';
      toast.success('Message updated');
    } catch (error) {
      toast.error(error.message);
    } finally {
      setEditSaving(false);
    }
  }

  function sendText(event) {
    event?.preventDefault();
    if (editingMessage) {
      saveEditedMessage(event);
      return;
    }
    const messageText = text.trim();
    if (!messageText || !socket || !connected) return;
    const clientMessageId = crypto.randomUUID();
    const replyToId = replyTarget?._id;
    const optimistic = {
      clientMessageId,
      senderId: user._id,
      type: 'text',
      text: messageText,
      replyTo: replyTarget ? {
        _id: replyTarget._id,
        senderId: replyTarget.senderId,
        type: replyTarget.type,
        text: replyTarget.text,
        deleted: false
      } : null,
      animateEmoji: Boolean(emojiMessageClass(messageText)),
      status: 'sent',
      reactions: [],
      createdAt: new Date().toISOString(),
      pending: true
    };
    setMessages((list) => sortAndMerge(list, [optimistic]));
    setText('');
    setReplyTarget(null);
    setAttachmentOpen(false);
    textRef.current?.focus({ preventScroll: true });
    if (textRef.current) textRef.current.style.height = 'auto';
    setEmojiOpen(false);
    socket.emit('typing_stop');
    clearTimeout(typingTimer.current);
    requestAnimationFrame(() => bottomRef.current?.scrollIntoView({ behavior: 'smooth' }));
    transmitText(messageText, clientMessageId, replyToId);
  }

  function transmitText(messageText, clientMessageId, replyToId = null) {
    if (!socket?.connected) {
      setMessages((list) => list.map((message) => message.clientMessageId === clientMessageId
        ? { ...message, pending: false, failed: true }
        : message));
      toast.error('You are offline. Reconnect and retry this message.');
      return;
    }
    socket.timeout(10000).emit('send_message', {
      conversationId,
      type: 'text',
      text: messageText,
      ...(replyToId ? { replyTo: replyToId } : {}),
      clientMessageId
    }, (timeoutError, result) => {
      if (timeoutError || result?.error) {
        setMessages((list) => list.map((message) => message.clientMessageId === clientMessageId && message.pending
          ? { ...message, pending: false, failed: true }
          : message));
        if (result?.error) toast.error(result.error);
        else if (timeoutError) toast.error('Message confirmation timed out. You can retry it.');
      } else if (result?.message) {
        setMessages((list) => sortAndMerge(list, [result.message]));
      }
    });
  }

  function retryText(message) {
    if (!connected) {
      toast.error('Reconnect before retrying this message.');
      return;
    }
    setMessages((list) => list.map((item) => item.clientMessageId === message.clientMessageId
      ? { ...item, pending: true, failed: false }
      : item));
    transmitText(message.text, message.clientMessageId, message.replyTo?._id);
  }

  async function sendImage() {
    if (!imagePreview || !connected) return;
    setUploadProgress(0);
    try {
      const { image } = await api.upload('/uploads/image', imagePreview.file, setUploadProgress);
      const result = await api.post('/messages', {
        conversationId,
        type: 'image',
        ...(replyTarget?._id ? { replyTo: replyTarget._id } : {}),
        imageUrl: image.url,
        imagePublicId: image.publicId,
        clientMessageId: crypto.randomUUID()
      });
      setMessages((list) => sortAndMerge(list, [result.message]));
      updateLatestMessage(result.message);
      setImagePreview(null);
      setReplyTarget(null);
      toast.success('Photo sent');
      requestAnimationFrame(() => bottomRef.current?.scrollIntoView({ behavior: 'smooth' }));
    } catch (error) {
      toast.error(error.message);
    } finally {
      setUploadProgress(null);
    }
  }

  function chooseFile(event) {
    setAttachmentOpen(false);
    const file = event.target.files?.[0];
    if (!file) return;
    const allowed = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
    if (!allowed.includes(file.type)) {
      toast.error('Choose a JPG, PNG, WebP, or GIF image.');
      event.target.value = '';
      return;
    }
    if (file.size > MAX_IMAGE_SIZE_MB * 1024 * 1024) {
      toast.error(`Images must be no larger than ${MAX_IMAGE_SIZE_MB} MB.`);
      event.target.value = '';
      return;
    }
    setImagePreview({ file, url: URL.createObjectURL(file) });
    event.target.value = '';
  }

  function explainVoiceMessages() {
    toast('Voice messages are not supported yet.');
  }

  const setReaction = useCallback(async (message, emoji) => {
    try {
      const { message: updated } = await api.post(`/messages/${message._id}/reactions`, { emoji });
      setMessages((list) => sortAndMerge(list, [updated]));
    } catch (error) {
      toast.error(error.message);
    }
  }, []);

  const closeActionMenu = useCallback(() => setActionMenu(null), []);
  const closeHeaderMenu = useCallback(() => setHeaderMenu(null), []);

  function openMessageMenu(message, x, y) {
    if (!message._id || message.pending) return;
    const itemCount = 2 + (message.type !== 'call' ? 1 : 0)
      + (message.type === 'text' && message.senderId === user._id ? 1 : 0);
    setActionMenu({
      messageId: message._id,
      position: getMenuPosition(x, y, itemCount)
    });
  }

  function onMessageContextMenu(message, event) {
    event.preventDefault();
    if (window.matchMedia('(hover: none) and (pointer: coarse)').matches) return;
    openMessageMenu(message, event.clientX, event.clientY);
  }

  function onMessagePointerDown(message, event) {
    longPressTriggered.current = false;
    if (!message._id || message.pending || message.type === 'call'
      || (event.pointerType === 'mouse' && event.button !== 0)
      || event.target.closest('.message-tools, .message-menu-toggle, .mobile-reaction-toggle, .reaction-list, .message-meta button, .reply-quote')) return;
    pointerGesture.current = {
      pointerId: event.pointerId,
      message,
      x: event.clientX,
      y: event.clientY,
      offset: 0
    };
    if (event.pointerType === 'touch') {
      longPressTimer.current = setTimeout(() => {
        longPressTriggered.current = true;
        setReactionTarget(message.clientMessageId ?? message._id);
        window.navigator.vibrate?.(18);
      }, 550);
    }
  }

  function onMessagePointerMove(event) {
    const gesture = pointerGesture.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const deltaX = event.clientX - gesture.x;
    const deltaY = event.clientY - gesture.y;
    if (Math.abs(deltaY) > 12 && Math.abs(deltaY) > Math.abs(deltaX)) {
      clearTimeout(longPressTimer.current);
      pointerGesture.current = null;
      setSwipeGesture(null);
      return;
    }
    if (deltaX < -8) {
      clearTimeout(longPressTimer.current);
      pointerGesture.current = null;
      setSwipeGesture(null);
      return;
    }
    if (deltaX > 8 && deltaX > Math.abs(deltaY)) {
      clearTimeout(longPressTimer.current);
      gesture.offset = deltaX;
      setSwipeGesture({ messageId: gesture.message._id, offset: Math.min(deltaX, 76) });
      if (event.cancelable) event.preventDefault();
    }
  }

  function onMessagePointerEnd(event) {
    const gesture = pointerGesture.current;
    if (gesture && gesture.pointerId === event.pointerId && gesture.offset > 8) {
      suppressNextClick.current = true;
      setTimeout(() => { suppressNextClick.current = false; }, 0);
      if (gesture.offset >= 64) chooseReplyTarget(gesture.message);
    }
    clearTimeout(longPressTimer.current);
    pointerGesture.current = null;
    setSwipeGesture(null);
  }

  function onMessagePointerCancel() {
    clearTimeout(longPressTimer.current);
    pointerGesture.current = null;
    setSwipeGesture(null);
  }

  function onMessageClick(event) {
    if (suppressNextClick.current) {
      event.preventDefault();
      event.stopPropagation();
      suppressNextClick.current = false;
      return;
    }
    if (!longPressTriggered.current) return;
    event.preventDefault();
    event.stopPropagation();
    longPressTriggered.current = false;
  }

  async function deleteSelectedMessage() {
    if (!confirmation) return;
    setDeleting(true);
    try {
      await api.delete(`/messages/${confirmation.messageId}`, { scope: confirmation.scope });
      hiddenMessageIds.current.add(confirmation.messageId);
      setMessages((list) => list
        .map((message) => confirmation.scope === 'both'
          && String(message.replyTo?._id) === String(confirmation.messageId)
          ? { ...message, replyTo: { ...message.replyTo, deleted: true, text: '' } }
          : message)
        .filter((message) => message._id !== confirmation.messageId));
      setReplyTarget((target) => String(target?._id) === String(confirmation.messageId) ? null : target);
      setConfirmation(null);
      toast.success(confirmation.scope === 'both' ? 'Message deleted for both of you' : 'Message deleted for you');
      refreshConversation().catch((error) => toast.error(`Message deleted, but the conversation preview could not refresh: ${error.message}`));
    } catch (error) {
      toast.error(error.message);
    } finally {
      setDeleting(false);
    }
  }

  async function handleBlockAction() {
  if (!blockConfirmation || !partner?._id) return;

  const action = blockConfirmation.action;

  setBlockBusy(true);

  try {
    if (action === 'block') {
      await api.post(`/blocked-users/${partner._id}`);
      setPartnerBlocked(true);
      toast.success(`${partner.displayName ?? 'User'} blocked successfully`);
    } else {
      await api.delete(`/blocked-users/${partner._id}`);
      setPartnerBlocked(false);
      toast.success(`${partner.displayName ?? 'User'} unblocked successfully`);
    }

    setBlockConfirmation(null);
  } catch (error) {
    toast.error(error.message);
  } finally {
    setBlockBusy(false);
  }
}

  function startContactCall(type) {
    setContactInfoOpen(false);
    callControls.startCall(type);
  }

  function requestBlockToggle() {
    setContactInfoOpen(false);
    setBlockConfirmation({ action: partnerBlocked ? 'unblock' : 'block' });
  }

  const selectedMenuMessage = messages.find((message) => message._id === actionMenu?.messageId);
  const messageMenuItems = [
    ...(selectedMenuMessage && selectedMenuMessage.type !== 'call' ? [{
      label: 'Reply',
      onSelect: () => chooseReplyTarget(selectedMenuMessage)
    }] : []),
    ...(selectedMenuMessage?.type === 'text' && selectedMenuMessage.senderId === user._id ? [{
      label: 'Edit',
      onSelect: () => beginEdit(selectedMenuMessage)
    }] : []),
    { label: 'Delete for me', danger: true, onSelect: () => setConfirmation({ messageId: actionMenu?.messageId, scope: 'me' }) },
    { label: 'Delete for both', danger: true, onSelect: () => setConfirmation({ messageId: actionMenu?.messageId, scope: 'both' }) }
  ];
  const headerMenuItems = [
    { label: 'Contact details', onSelect: () => setContactInfoOpen(true) },
    { label: 'Delete for me', danger: true, onSelect: () => setConversationConfirmation({ scope: 'me' }) },
    { label: 'Delete for both', danger: true, onSelect: () => setConversationConfirmation({ scope: 'both' }) }
  ];
  const messageConfirmation = confirmation?.messageId
    ? confirmation.scope === 'both'
      ? {
        title: 'Delete this message for both?',
        message: 'This will remove the message from both participants’ histories. This action cannot be undone.',
        confirmLabel: 'Delete for both'
      }
      : {
        title: 'Delete this message for you?',
        message: 'This message will be removed from your account only. The other person can still see it.',
        confirmLabel: 'Delete for me'
      }
    : null;
  const conversationConfirmationCopy = conversationConfirmation
    ? {
      title: conversationConfirmation.scope === 'both'
        ? 'Delete this conversation for both?'
        : 'Delete this conversation for you?',
      message: conversationConfirmation.scope === 'both'
        ? 'This will delete the conversation history for both participants. This action cannot be undone.'
        : 'This will delete the conversation from your account. The other person will still have their messages.',
      confirmLabel: conversationConfirmation.scope === 'both' ? 'Delete for both' : 'Delete for me'
    }
    : null;

  async function deleteCurrentConversation() {
    if (!conversationConfirmation || conversationDeleting) return;
    setConversationDeleting(true);
    try {
      await api.delete(`/conversations/${conversationId}`, { scope: conversationConfirmation.scope });
      setConversationConfirmation(null);
      toast.success(conversationConfirmation.scope === 'both'
        ? 'Conversation deleted for both of you'
        : 'Conversation deleted for you');
      navigate('/', { replace: true });
      refreshConversation().catch((error) => toast.error(`Deleted, but the conversation list could not refresh: ${error.message}`));
    } catch (error) {
      toast.error(error.message);
    } finally {
      setConversationDeleting(false);
    }
  }

  if ((conversationLoading && !conversation) || (!conversation && !conversationError) || (conversationIsValid && loading)) {
    return <main className="app-loading"><span className="spinner" />Finding your conversation…</main>;
  }
  if (conversationError && !conversation) {
    return (
      <main className="app-loading">
        <p>{conversationError}</p>
        <button type="button" className="button conversation-retry" onClick={() => navigate('/')}>Back to conversations</button>
      </main>
    );
  }
  if (!conversationIsValid) {
    return <main className="app-loading"><span className="spinner" />Returning to your conversations…</main>;
  }
  if (loading) {
    return <main className="app-loading"><span className="spinner" />Loading your messages…</main>;
  }

  const wallpaper = chatPreferences?.wallpaper ?? { type: 'default', value: '', customImageUrl: '' };
  const contactPresence = partner?.isOnline === null && partner?.lastSeen === null
    ? 'Presence unavailable'
    : partner?.isOnline
      ? 'Online now'
      : lastSeen;
  const contactSharedMedia = messages
    .filter((message) => message.type === 'image'
      && !message.pending
      && !message.failed
      && !message.deleted
      && message._id
      && message.imageUrl
      && (chatPreferences.media.autoDownloadImages || loadedMediaIds.has(message._id)))
    .slice(-6)
    .reverse()
    .map((message) => ({ id: message._id, url: message.imageUrl }));
  const wallpaperStyle = wallpaper.type === 'custom' && wallpaper.customImageUrl
    ? { '--chat-canvas': `url("${wallpaper.customImageUrl}") center / cover no-repeat fixed` }
    : wallpaper.type === 'solid' && /^#[0-9a-f]{6}$/i.test(wallpaper.value)
      ? { '--chat-canvas': wallpaper.value }
      : wallpaper.type === 'pattern'
        ? { '--chat-canvas': {
          dots: 'radial-gradient(circle, rgba(103,88,145,.16) 1px, transparent 1.5px) 0 0 / 18px 18px',
          waves: 'repeating-radial-gradient(circle at 0 0, transparent 0, transparent 18px, rgba(103,88,145,.12) 19px, transparent 20px)',
          petals: 'radial-gradient(ellipse at 20% 30%, rgba(167,139,250,.18) 0 12%, transparent 13%), radial-gradient(ellipse at 80% 70%, rgba(244,114,182,.12) 0 12%, transparent 13%)'
        }[wallpaper.value] ?? 'transparent' }
        : { '--chat-canvas': 'transparent' };

  return (
    <>
    <main className="workspace-chat" style={wallpaperStyle}>
      <div className="app-frame chat-frame">
        <header className="chat-header">
          <div className="header-brand"><span className="brand-mark"><MessageCircle size={17} fill="currentColor" /></span><span>twotalk<span className="brand-dot">.</span></span></div>
          <div className="partner-heading">
            <button type="button" className="chat-back-button icon-button" aria-label="Back to conversations" title="Back to conversations" onClick={() => navigate('/')}>
              <ArrowLeft size={18} />
            </button>
            <button
              type="button"
              className="partner-avatar-wrap profile-avatar-button"
              aria-label={`View ${partner?.displayName ?? 'profile'} photo`}
              onClick={() => setPhotoUser(partner)}
            >
              <Avatar user={partner} size="md" />
              <span className={`presence-dot ${partner?.isOnline ? 'online' : ''}`} />
            </button>
            <div className="partner-info">
              <strong>
                <span className="partner-display-name">{partner?.displayName ?? 'Your person'}</span>
                {conversation.unreadCount > 0 && <span className="unread-badge">{conversation.unreadCount > 9 ? '9+' : conversation.unreadCount}</span>}
              </strong>
              <span className={partner?.isOnline ? 'online-label' : ''}>{partnerTyping ? <><i className="typing-dots"><b /><b /><b /></i> typing</> : partner?.isOnline ? 'Online now' : lastSeen}</span>
            </div>
          </div>
          <div className="header-actions">
            <div className={`connection-status ${connected ? 'is-connected' : ''}`} title={connected ? 'Connected' : 'Reconnecting'}>
              {connected ? <Wifi size={15} /> : <WifiOff size={15} />}<span>{connected ? 'Connected' : 'Offline'}</span>
            </div>
            <button type="button" className={`syncplay-trigger ${syncPlayOpen ? 'is-open' : ''}`} aria-label={syncPlayOpen ? 'Close SyncPlay' : 'Open SyncPlay'} title={syncPlayOpen ? 'Close Listen Together' : 'Listen together'} aria-expanded={syncPlayOpen} aria-controls="chat-syncplay-panel" onClick={() => setSyncPlayOpen((open) => !open)}>
              <Headphones size={17} /><span>Listen together</span>
            </button>
            <button type="button" className="icon-button call-header-button" aria-label="Start audio call" title="Start audio call" onClick={() => callControls.startCall('audio')} disabled={!connected || Boolean(callControls.call) || !partner}><Phone size={17} /></button>
            <button type="button" className="icon-button call-header-button" aria-label="Start video call" title="Start video call" onClick={() => callControls.startCall('video')} disabled={!connected || Boolean(callControls.call) || !partner}><Video size={17} /></button>
            <button
              type="button"
              className="icon-button"
              aria-label="Conversation options"
              aria-haspopup="menu"
              aria-expanded={Boolean(headerMenu)}
              onClick={(event) => {
                const rect = event.currentTarget.getBoundingClientRect();
                setHeaderMenu({
                  position: getMenuPosition(rect.right, rect.bottom, headerMenuItems.length)
                });
              }}
            >
              <MoreHorizontal size={22} />
            </button>
          </div>
        </header>

        {syncPlayOpen && <SyncPlayPanel
          conversationId={conversationId}
          partner={partner}
          userId={String(user._id)}
          connected={connected}
          syncPlay={syncPlay}
          onClose={() => setSyncPlayOpen(false)}
        />}

        <div className="conversation-caption"><span className="caption-line" /><span>YOUR PRIVATE SPACE</span><span className="caption-line" /></div>
        {!connected && <div className="offline-banner"><WifiOff size={14} /> Reconnecting — messages will send when you’re back online.</div>}

        <section className="message-scroll" ref={scrollRef} onScroll={handleScroll} aria-label="Conversation">
          {loadingOlder && <div className="older-loading"><span className="spinner small" /> Loading earlier messages…</div>}
          {!messages.length ? (
            <div className="empty-state">
              <div className="empty-art"><span className="empty-spark spark-a">✦</span><span className="empty-heart">♡</span><span className="empty-spark spark-b">✧</span></div>
              <span className="eyebrow">A FRESH PAGE</span>
              <h1>It’s quiet in here.</h1>
              <p>Send the first message. It can be anything — a hello, a thought, or just a little heart.</p>
              <button className="empty-cta" onClick={() => textRef.current?.focus()}>Say hello <ArrowUp size={15} /></button>
            </div>
          ) : (
            <div className="message-list">
              {messages.map((message, index) => {
                const previous = messages[index - 1];
                const messageDate = new Date(message.createdAt);
                const previousDate = previous ? new Date(previous.createdAt) : null;
                const newDay = !previousDate || previousDate.toDateString() !== messageDate.toDateString();
                const groupedWithPrevious = Boolean(previous
                  && !newDay
                  && message.type !== 'call'
                  && previous.type !== 'call'
                  && message.senderId === previous.senderId
                  && Math.abs(messageDate.getTime() - previousDate.getTime()) <= 5 * 60 * 1000);
                const own = message.senderId === user._id;
                const reactions = message.reactions ?? [];
                const reactionSummary = summarizeReactions(reactions);
                const myReaction = reactions.find((reaction) => reaction.userId === user._id)?.emoji;
                const emojiClass = message.type === 'text' ? emojiMessageClass(message.text) : '';
                const emojiMotion = emojiClass ? emojiMotionClass(message.text, emojiClass, message.animateEmoji) : '';
                const messageKey = message.clientMessageId ?? message._id;
                const isSwipeTarget = matchesSwipeGesture(swipeGesture, message._id);
                return (
                  <div key={messageKey}>
                    {newDay && <div className="date-divider"><span>{initials(message.createdAt)}</span></div>}
                    <div className={`message-row ${own ? 'message-own' : 'message-theirs'} ${groupedWithPrevious ? 'message-grouped' : ''}`}>
                      {!own && !groupedWithPrevious && <Avatar user={partner} size="xs" className="message-avatar" />}
                      <article
                        ref={(element) => {
                          if (!message._id) return;
                          if (element) messageElements.current.set(message._id, element);
                          else messageElements.current.delete(message._id);
                        }}
                        data-message-id={message._id}
                        className={`message-bubble ${own ? 'bubble-own' : 'bubble-theirs'} ${groupedWithPrevious ? 'message-grouped' : ''} ${message.pending ? 'bubble-pending' : ''} ${reactionTarget === messageKey ? 'message-actions-open' : ''}`}
                        style={isSwipeTarget ? { transform: `translateX(${swipeGesture.offset}px)` } : undefined}
                        onContextMenu={(event) => onMessageContextMenu(message, event)}
                        onPointerDown={(event) => onMessagePointerDown(message, event)}
                        onPointerMove={onMessagePointerMove}
                        onPointerUp={onMessagePointerEnd}
                        onPointerCancel={onMessagePointerCancel}
                        onClickCapture={onMessageClick}
                      >
                        {isSwipeTarget && <span className="reply-swipe-indicator" style={{ opacity: Math.min(swipeGesture.offset / 64, 1) }}><Reply size={17} /></span>}
                        {message._id && message.type !== 'call' && <>
                          <div className={`message-tools ${reactionTarget === messageKey ? 'reaction-tools-open' : ''}`}>
                            {QUICK_REACTIONS.map((emoji) => <button key={emoji} type="button" aria-label={`React with ${emoji}`} onClick={() => { setReaction(message, emoji); setReactionTarget(null); }}>{emoji}</button>)}
                          </div>
                          <button type="button" className="mobile-reaction-toggle" aria-label="Choose a reaction" onClick={() => setReactionTarget((target) => target === messageKey ? null : messageKey)}><Smile size={15} /></button>
                        </>}
                        {message._id && <button
                          type="button"
                          className="message-menu-toggle"
                          aria-label="Message actions"
                          aria-haspopup="menu"
                          onClick={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                            setReactionTarget(null);
                            const rect = event.currentTarget.getBoundingClientRect();
                            openMessageMenu(message, rect.right, rect.bottom);
                          }}
                        ><MoreHorizontal size={17} /></button>}
                        {message.replyTo && <button
                          type="button"
                          className={`reply-quote ${message.replyTo.deleted ? 'reply-quote-deleted' : ''}`}
                          aria-label={message.replyTo.deleted ? 'Original message was deleted' : 'Go to replied message'}
                          onClick={(event) => {
                            event.stopPropagation();
                            if (!message.replyTo.deleted) navigateToOriginal(message.replyTo._id);
                          }}
                        >
                          <strong>{message.replyTo.deleted
                            ? 'Deleted message'
                            : message.replyTo.senderId === user._id ? (user.displayName ?? 'You') : (partner?.displayName ?? 'Them')}</strong>
                          <span>{replyMessageLabel(message.replyTo)}</span>
                        </button>}
                        {message.type === 'call'
                          ? <div className="call-log-content">
                            <span className={`call-log-icon ${message.callStatus === 'missed' || message.callStatus === 'failed' ? 'call-log-missed' : ''}`}>
                              {message.callType === 'video' ? <Video size={17} /> : <PhoneCall size={17} />}
                            </span>
                            <span><strong>{callLogLabel(message)}</strong><small>{message.callStatus === 'missed' ? 'Give them a little ring back' : 'A private call between you two'}</small></span>
                          </div>
                          : message.type === 'image'
                          ? chatPreferences.media.autoDownloadImages || loadedMediaIds.has(message._id)
                            ? <button className="message-image-button" onClick={() => setImageViewer(message.imageUrl)} aria-label="Open shared image"><img src={message.imageUrl} alt="Shared in your conversation" loading="lazy" /></button>
                            : <button type="button" className="message-media-load" onClick={() => setLoadedMediaIds((current) => new Set(current).add(message._id))}>Load image</button>
                          : <p className={emojiClass}>{emojiClass
                            ? <span className={`emoji-motion-wrap ${emojiMotion}`}>{message.text}</span>
                            : renderTextWithLinks(message.text, chatPreferences.messages.linkPreviews)}</p>}
                        {message.text && message.type === 'image' && <p className="image-caption">{renderTextWithLinks(message.text, chatPreferences.messages.linkPreviews)}</p>}
                        {reactionSummary.length > 0 && <div className="reaction-list">{reactionSummary.map((reaction) => <button key={`${reaction.emoji}-${reaction.count}`} className={myReaction === reaction.emoji ? 'reaction-selected' : ''} aria-pressed={myReaction === reaction.emoji} aria-label={`React with ${reaction.emoji}, ${reaction.count} ${reaction.count === 1 ? 'reaction' : 'reactions'}`} onClick={() => setReaction(message, reaction.emoji)}><span className="reaction-emoji">{reaction.emoji}</span><span>{reaction.count}</span></button>)}</div>}
                        <div className={`message-meta ${own ? 'meta-own' : ''}`}>
                          {message.isEdited && <span className="edited-label">Edited</span>}
                          {chatPreferences.messages.showTimestamps && <time>{timeLabel(message.createdAt)}</time>}
                          {own && (message.pending
                            ? <span className="receipt-pending">Sending…</span>
                            : message.failed
                              ? <button className="message-retry" onClick={() => retryText(message)} disabled={!connected}>Retry</button>
                              : message.status === 'read'
                                ? <CheckCheck size={14} className="receipt-read" />
                                : message.status === 'delivered'
                                  ? <CheckCheck size={14} />
                                  : <Check size={14} />)}
                        </div>
                      </article>
                    </div>
                  </div>
                );
              })}
              {partnerTyping && <div className="message-row message-theirs typing-row"><Avatar user={partner} size="xs" /><span><i className="typing-dots"><b /><b /><b /></i></span></div>}
              <div ref={bottomRef} className="scroll-anchor" />
            </div>
          )}
          {showScrollDown && <button className="scroll-down-button" aria-label="Scroll to latest message" onClick={() => bottomRef.current?.scrollIntoView({ behavior: 'smooth' })}><ArrowDown size={17} /></button>}
        </section>

        <form className="composer-wrap" onSubmit={sendText}>
          {emojiOpen && <div className="emoji-popover"><Suspense fallback={<div className="emoji-loading"><span className="spinner small" /> Loading emoji…</div>}><EmojiPicker className="twotalk-emoji-picker" emojiStyle="native" theme={theme === 'daylight' ? 'light' : 'dark'} onEmojiClick={(emoji) => { updateTyping(text + emoji.emoji); textRef.current?.focus(); }} width={310} height={350} searchDisabled={false} skinTonesDisabled /></Suspense></div>}
          {replyTarget && <div className="composer-context reply-context">
            <div className="composer-context-copy">
              <strong>Replying to {replyTarget.senderId === user._id ? (user.displayName ?? 'yourself') : (partner?.displayName ?? 'them')}</strong>
              <span>{replyMessageLabel(replyTarget)}</span>
            </div>
            <button type="button" className="composer-context-close" aria-label="Cancel reply" onClick={() => setReplyTarget(null)}><X size={17} /></button>
          </div>}
          {editingMessage && <div className="composer-context edit-context">
            <strong>Editing message</strong>
            <button type="button" className="edit-cancel-button" onClick={cancelEdit} disabled={editSaving}>Cancel</button>
          </div>}
          <div className={`composer-input-row ${hasDraft ? 'composer-input-row-has-draft' : ''} ${editingMessage ? 'composer-input-row-editing' : ''}`}>
            <button type="button" className={`composer-tool ${emojiOpen ? 'tool-active' : ''}`} aria-label="Open emoji picker" aria-expanded={emojiOpen} onClick={() => { setAttachmentOpen(false); setEmojiOpen((value) => !value); }}><Smile size={20} /></button>
            <div className="attachment-menu-wrap" ref={attachmentMenuRef}>
              <button
                ref={attachmentButtonRef}
                type="button"
                className={`composer-tool attachment-trigger ${attachmentOpen ? 'tool-active' : ''}`}
                aria-label="Attach a photo"
                aria-expanded={attachmentOpen}
                aria-controls="chat-attachment-menu"
                onClick={() => { setEmojiOpen(false); setAttachmentOpen((value) => !value); }}
              >
                <Plus size={21} />
              </button>
              {attachmentOpen && <div className="attachment-menu" id="chat-attachment-menu" role="group" aria-label="Choose a photo source">
                <button type="button" onClick={() => { setAttachmentOpen(false); fileRef.current?.click(); }}><ImagePlus size={18} /><span>Choose an image</span></button>
                <button type="button" onClick={() => { setAttachmentOpen(false); cameraRef.current?.click(); }}><Camera size={18} /><span>Take a photo</span></button>
              </div>}
            </div>
            <input ref={fileRef} hidden type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={chooseFile} />
            <input ref={cameraRef} hidden type="file" accept="image/png,image/jpeg,image/webp,image/gif" capture="environment" onChange={chooseFile} />
            <textarea
              ref={textRef}
              rows={1}
              enterKeyHint="send"
              value={text}
              onChange={(event) => {
                updateTyping(event.target.value);
                event.target.style.height = 'auto';
                event.target.style.height = `${Math.min(event.target.scrollHeight, 132)}px`;
              }}
              onKeyDown={(event) => {
                if (shouldSendOnEnter({
                  key: event.key,
                  shiftKey: event.shiftKey,
                  ctrlKey: event.ctrlKey,
                  metaKey: event.metaKey,
                  enterToSend: chatPreferences.messages.enterToSend
                })) {
                  event.preventDefault();
                  sendText(event);
                }
                if (event.key === 'Escape') {
                  setEmojiOpen(false);
                  setAttachmentOpen(false);
                }
              }}
              placeholder="Message"
              maxLength={5000}
              disabled={!connected}
              aria-label="Message"
            />
            {editingMessage
              ? <button type="submit" className="save-edit-button" disabled={!connected || !text.trim() || editSaving}>Save</button>
              : text.trim()
              ? <button type="submit" className="send-button" disabled={!connected} aria-label="Send message"><Send size={18} /></button>
              : <button type="button" className="composer-tool composer-voice-button" aria-label="Voice messages are not supported yet" title="Voice messages are not supported yet" onClick={explainVoiceMessages}><Mic size={20} /></button>}
          </div>
        </form>

        <footer className="app-footer"><span>YOUR CONVERSATION, YOURS ALONE</span><span>✦</span><span>TWOTALK</span></footer>
      </div>

      {imagePreview && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && uploadProgress === null) setImagePreview(null); }}>
        <section className="image-preview-card" role="dialog" aria-modal="true" aria-label="Preview image">
          <div className="dialog-heading"><div><span className="eyebrow">A LITTLE MOMENT</span><h2>Send a photo</h2></div><button className="icon-button quiet" aria-label="Cancel" disabled={uploadProgress !== null} onClick={() => setImagePreview(null)}><X size={20} /></button></div>
          <img className="image-preview" src={imagePreview.url} alt="Preview to send" />
          {uploadProgress !== null && <div className="upload-progress"><span style={{ width: `${uploadProgress}%` }} /></div>}
          <button className="button image-send-button" disabled={!connected || uploadProgress !== null} onClick={sendImage}>{uploadProgress !== null ? `Uploading ${uploadProgress}%…` : <><Send size={16} /> Send photo</>}</button>
          <small>JPG, PNG, WebP or GIF · up to 5 MB</small>
        </section>
      </div>}
      {imageViewer && <div className="image-viewer" onClick={() => setImageViewer(null)} role="dialog" aria-modal="true" aria-label="Shared image viewer">
        <button ref={imageViewerCloseRef} type="button" className="icon-button viewer-close" aria-label="Close image" onClick={() => setImageViewer(null)}><X size={22} /></button>
        {chatPreferences.media.saveReceivedMedia && <a className="viewer-download" href={imageViewer.replace('/image/upload/', '/image/upload/fl_attachment/')} download onClick={(event) => event.stopPropagation()}>Download</a>}
        <img src={imageViewer} alt="Shared full size" onClick={(event) => event.stopPropagation()} />
      </div>}
      {contactInfoOpen && (
        <ContactInfoPanel
          user={partner}
          presence={contactPresence}
          callDisabled={!connected || Boolean(callControls.call) || !partner}
          blocked={partnerBlocked}
          sharedMedia={contactSharedMedia}
          nestedViewerOpen={Boolean(photoUser || imageViewer)}
          onClose={() => setContactInfoOpen(false)}
          onViewPhoto={() => setPhotoUser(partner)}
          onViewSharedMedia={setImageViewer}
          onStartCall={startContactCall}
          onToggleBlock={requestBlockToggle}
        />
      )}
      {actionMenu && (
        <ContextMenu items={messageMenuItems} position={actionMenu.position} onClose={closeActionMenu} />
      )}
      {headerMenu && (
        <ContextMenu items={headerMenuItems} position={headerMenu.position} onClose={closeHeaderMenu} />
      )}
      {conversationConfirmationCopy && (
        <ConfirmDialog
          {...conversationConfirmationCopy}
          busy={conversationDeleting}
          busyLabel="Deleting..."
          onConfirm={deleteCurrentConversation}
          onCancel={() => !conversationDeleting && setConversationConfirmation(null)}
        />
      )}
      {messageConfirmation && (
        <ConfirmDialog
          {...messageConfirmation}
          busy={deleting}
          busyLabel='Deleting...'
          onConfirm={deleteSelectedMessage}
          onCancel={() => !deleting && setConfirmation(null)}
        />
      )}
      {blockConfirmation && (
  <ConfirmDialog
    title={
      blockConfirmation.action === 'block'
        ? 'Block this user?'
        : 'Unblock this user?'
    }
    message={
      blockConfirmation.action === 'block'
        ? `You will no longer be able to exchange messages or calls with ${partner?.displayName ?? 'this user'}.`
        : `${partner?.displayName ?? 'This user'} will be allowed to contact you again.`
    }
    confirmLabel={
      blockConfirmation.action === 'block' ? 'Block User' : 'Unblock User'
    }
    busy={blockBusy}
    busyLabel={
      blockConfirmation.action === 'block' ? 'Blocking…' : 'Unblocking…'
    }
    onConfirm={handleBlockAction}
    onCancel={() => !blockBusy && setBlockConfirmation(null)}
  />
)}
      {uploadProgress !== null && imagePreview && <div className="upload-status"><span className="spinner small" /> Uploading your photo · {uploadProgress}%</div>}
    </main>
    {photoUser && <ProfilePhotoViewer user={photoUser} onClose={() => setPhotoUser(null)} />}
    </>
  );
}
