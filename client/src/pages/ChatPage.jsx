import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import {
  ArrowDown, ArrowUp, Check, CheckCheck, MessageCircle, MoreHorizontal, Phone,
  PhoneCall, Plus, Send, Smile, Video, Wifi, WifiOff, X
} from 'lucide-react';
import toast from 'react-hot-toast';
import Avatar from '../components/Avatar';
import CallOverlay from '../components/CallOverlay';
import InstallPrompt from '../components/InstallPrompt';
import SettingsDialog from '../components/SettingsDialog';
import { useAuth } from '../context/AuthContext';
import useCall from '../hooks/useCall';
import { api, socketUrl } from '../services/api';
import { getSavedTheme, THEMES } from '../utils/themes';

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

export default function ChatPage() {
  const { user, setUser, logout } = useAuth();
  const [partner, setPartner] = useState(null);
  const [conversationId, setConversationId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [cursor, setCursor] = useState(null);
  const [socket, setSocket] = useState(null);
  const [connected, setConnected] = useState(false);
  const [partnerTyping, setPartnerTyping] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [imagePreview, setImagePreview] = useState(null);
  const [imageViewer, setImageViewer] = useState(null);
  const [uploadProgress, setUploadProgress] = useState(null);
  const [theme, setTheme] = useState(getSavedTheme);
  const [showScrollDown, setShowScrollDown] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [reactionTarget, setReactionTarget] = useState(null);
  const messagesRef = useRef([]);
  const scrollRef = useRef(null);
  const bottomRef = useRef(null);
  const fileRef = useRef(null);
  const textRef = useRef(null);
  const typingTimer = useRef(null);
  const previousScroll = useRef(null);
  const userRef = useRef(user);
  userRef.current = user;
  const callControls = useCall(socket, partner);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('twotalk-theme', theme);
    const themeColor = THEMES.find((option) => option.id === theme)?.color;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', themeColor ?? '#101118');
  }, [theme]);

  useEffect(() => {
    document.title = unreadCount ? `(${unreadCount}) TwoTalk` : 'TwoTalk — just us';
    const clearUnread = () => {
      if (document.visibilityState === 'visible') {
        setUnreadCount(0);
        const unread = messagesRef.current.filter((message) => message.senderId !== userRef.current._id && message.status !== 'read' && message._id);
        Promise.all(unread.map((message) => api.patch(`/messages/${message._id}/read`, {})))
          .catch((error) => toast.error(error.message));
      }
    };
    document.addEventListener('visibilitychange', clearUnread);
    return () => document.removeEventListener('visibilitychange', clearUnread);
  }, [unreadCount]);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => () => {
    if (imagePreview?.url.startsWith('blob:')) URL.revokeObjectURL(imagePreview.url);
  }, [imagePreview]);

  useEffect(() => {
    let active = true;
    async function loadInitial() {
      try {
        const { conversation, otherUser } = await api.get('/conversations');
        if (!active) return;
        setConversationId(conversation._id);
        setPartner(otherUser);
        const page = await api.get(`/conversations/${conversation._id}/messages?limit=40`);
        if (!active) return;
        setMessages(page.messages);
        setHasMore(page.hasMore);
        setCursor(page.nextCursor);
        const unread = page.messages.filter((message) => message.senderId !== user._id && message.status !== 'read');
        Promise.all(unread.map((message) => api.patch(`/messages/${message._id}/read`, {})))
          .catch((error) => toast.error(error.message));
      } catch (error) {
        toast.error(error.message);
      } finally {
        if (active) setLoading(false);
      }
    }
    loadInitial();
    return () => { active = false; };
  }, [user._id]);

  useEffect(() => {
    if (!conversationId) return undefined;
    const connection = io(socketUrl(), { withCredentials: true, reconnection: true, reconnectionAttempts: Infinity });
    setSocket(connection);
    connection.on('connect', () => {
      setConnected(true);
      connection.emit('join_conversation', conversationId, (result) => {
        if (result?.error) toast.error(result.error);
      });
    });
    connection.on('disconnect', () => {
      setConnected(false);
      setMessages((list) => list.map((message) => message.pending ? { ...message, pending: false, failed: true } : message));
    });
    connection.on('connect_error', (error) => {
      setConnected(false);
      if (error.message.includes('Unauthorized') || error.message.includes('expired')) {
        toast.error('Your session expired. Please sign in again.');
        logout().catch((logoutError) => toast.error(logoutError.message));
      }
    });
    connection.on('receive_message', (message) => {
      const currentMessages = messagesRef.current;
      setMessages((list) => sortAndMerge(list, [{ ...message, animateEmoji: true }]));
      const isActive = document.visibilityState === 'visible';
      if (message.senderId !== userRef.current._id) {
        if (isActive) api.patch(`/messages/${message._id}/read`, {}).catch((error) => toast.error(error.message));
        else setUnreadCount((count) => count + 1);
        if (!isActive && 'Notification' in window && Notification.permission === 'granted') {
          new Notification(partner?.displayName ?? 'New message', {
            body: message.type === 'image' ? 'Sent you a photo' : message.text,
            icon: '/icons/icon-192.svg',
            tag: message._id
          });
        }
        if (isActive && currentMessages.length && scrollRef.current) {
          const element = scrollRef.current;
          if (element.scrollHeight - element.scrollTop - element.clientHeight < 180) {
            requestAnimationFrame(() => bottomRef.current?.scrollIntoView({ behavior: 'smooth' }));
          }
        }
      } else {
        requestAnimationFrame(() => bottomRef.current?.scrollIntoView({ behavior: 'smooth' }));
      }
    });
    connection.on('message_sent', (message) => setMessages((list) => sortAndMerge(list, [{
      ...message,
      animateEmoji: Boolean(emojiMessageClass(message.text))
    }])));
    connection.on('message_delivered', ({ messageId, status }) => {
      setMessages((list) => list.map((message) => message._id === messageId ? { ...message, status } : message));
    });
    connection.on('message_read', ({ messageId, status }) => {
      setMessages((list) => list.map((message) => message._id === messageId ? { ...message, status } : message));
    });
    connection.on('message_reaction', (updated) => setMessages((list) => sortAndMerge(list, [updated])));
    connection.on('call:log', (message) => setMessages((list) => sortAndMerge(list, [message])));
    connection.on('user_online', ({ userId }) => {
      if (userId === partner?._id) setPartner((value) => ({ ...value, isOnline: true }));
    });
    connection.on('user_offline', ({ userId, lastSeen }) => {
      if (userId === partner?._id) setPartner((value) => ({ ...value, isOnline: false, lastSeen }));
    });
    connection.on('typing_start', ({ userId }) => {
      if (userId === partner?._id) setPartnerTyping(true);
    });
    connection.on('typing_stop', ({ userId }) => {
      if (userId === partner?._id) setPartnerTyping(false);
    });
    return () => {
      connection.disconnect();
      setSocket(null);
      clearTimeout(typingTimer.current);
    };
  }, [conversationId, partner?._id, partner?.displayName, logout]);

  useLayoutEffect(() => {
    if (previousScroll.current && scrollRef.current) {
      const { height, top } = previousScroll.current;
      scrollRef.current.scrollTop = top + scrollRef.current.scrollHeight - height;
      previousScroll.current = null;
    }
  }, [messages]);

  useEffect(() => {
    if (!loading) bottomRef.current?.scrollIntoView();
  }, [loading]);

  const lastSeen = useMemo(() => {
    if (!partner?.lastSeen) return 'Offline';
    const date = new Date(partner.lastSeen);
    return `Last seen ${date.toLocaleDateString([], { month: 'short', day: 'numeric' })} at ${timeLabel(date)}`;
  }, [partner?.lastSeen]);

  async function loadOlder() {
    if (!hasMore || loadingOlder || !cursor || !conversationId) return;
    setLoadingOlder(true);
    try {
      if (scrollRef.current) previousScroll.current = {
        height: scrollRef.current.scrollHeight,
        top: scrollRef.current.scrollTop
      };
      const page = await api.get(`/conversations/${conversationId}/messages?limit=40&before=${encodeURIComponent(cursor)}`);
      setMessages((list) => sortAndMerge(list, page.messages));
      setHasMore(page.hasMore);
      setCursor(page.nextCursor);
      const unread = page.messages.filter((message) => message.senderId !== user._id && message.status !== 'read');
      await Promise.all(unread.map((message) => api.patch(`/messages/${message._id}/read`, {})));
    } catch (error) {
      previousScroll.current = null;
      toast.error(error.message);
    } finally {
      setLoadingOlder(false);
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

  function sendText(event) {
    event?.preventDefault();
    const messageText = text.trim();
    if (!messageText || !socket || !connected) return;
    const clientMessageId = crypto.randomUUID();
    const optimistic = {
      clientMessageId,
      senderId: user._id,
      type: 'text',
      text: messageText,
      animateEmoji: Boolean(emojiMessageClass(messageText)),
      status: 'sent',
      reactions: [],
      createdAt: new Date().toISOString(),
      pending: true
    };
    setMessages((list) => sortAndMerge(list, [optimistic]));
    setText('');
    if (textRef.current) textRef.current.style.height = 'auto';
    setEmojiOpen(false);
    socket.emit('typing_stop');
    clearTimeout(typingTimer.current);
    requestAnimationFrame(() => bottomRef.current?.scrollIntoView({ behavior: 'smooth' }));
    transmitText(messageText, clientMessageId);
  }

  function transmitText(messageText, clientMessageId) {
    if (!socket?.connected) {
      setMessages((list) => list.map((message) => message.clientMessageId === clientMessageId
        ? { ...message, pending: false, failed: true }
        : message));
      toast.error('You are offline. Reconnect and retry this message.');
      return;
    }
    socket.timeout(10000).emit('send_message', { type: 'text', text: messageText, clientMessageId }, (timeoutError, result) => {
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
    transmitText(message.text, message.clientMessageId);
  }

  async function sendImage() {
    if (!imagePreview || !connected) return;
    setUploadProgress(0);
    try {
      const { image } = await api.upload('/uploads/image', imagePreview.file, setUploadProgress);
      const result = await api.post('/messages', {
        type: 'image',
        imageUrl: image.url,
        imagePublicId: image.publicId,
        clientMessageId: crypto.randomUUID()
      });
      setMessages((list) => sortAndMerge(list, [result.message]));
      setImagePreview(null);
      toast.success('Photo sent');
      requestAnimationFrame(() => bottomRef.current?.scrollIntoView({ behavior: 'smooth' }));
    } catch (error) {
      toast.error(error.message);
    } finally {
      setUploadProgress(null);
    }
  }

  function chooseFile(event) {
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

  const setReaction = useCallback(async (message, emoji) => {
    try {
      const { message: updated } = await api.post(`/messages/${message._id}/reactions`, { emoji });
      setMessages((list) => sortAndMerge(list, [updated]));
    } catch (error) {
      toast.error(error.message);
    }
  }, []);

  async function handleLogout() {
    try {
      await logout();
    } catch (error) {
      toast.error(error.message);
    }
  }

  if (loading) {
    return <main className="app-loading"><span className="spinner" />Finding your conversation…</main>;
  }

  return (
    <main className="chat-app">
      <div className="app-frame">
        <header className="chat-header">
          <div className="header-brand"><span className="brand-mark"><MessageCircle size={17} fill="currentColor" /></span><span>twotalk<span className="brand-dot">.</span></span></div>
          <div className="partner-heading">
            <div className="partner-avatar-wrap"><Avatar user={partner} size="md" /><span className={`presence-dot ${partner?.isOnline ? 'online' : ''}`} /></div>
            <div className="partner-info">
              <strong>{partner?.displayName ?? 'Your person'}{unreadCount > 0 && <span className="unread-badge">{unreadCount > 9 ? '9+' : unreadCount}</span>}</strong>
              <span className={partner?.isOnline ? 'online-label' : ''}>{partnerTyping ? <><i className="typing-dots"><b /><b /><b /></i> typing</> : partner?.isOnline ? 'Online now' : lastSeen}</span>
            </div>
          </div>
          <div className="header-actions">
            <div className={`connection-status ${connected ? 'is-connected' : ''}`} title={connected ? 'Connected' : 'Reconnecting'}>
              {connected ? <Wifi size={15} /> : <WifiOff size={15} />}<span>{connected ? 'Connected' : 'Offline'}</span>
            </div>
            <button type="button" className="icon-button call-header-button" aria-label="Start audio call" title="Start audio call" onClick={() => callControls.startCall('audio')} disabled={!connected || Boolean(callControls.call) || !partner}><Phone size={17} /></button>
            <button type="button" className="icon-button call-header-button" aria-label="Start video call" title="Start video call" onClick={() => callControls.startCall('video')} disabled={!connected || Boolean(callControls.call) || !partner}><Video size={17} /></button>
            <button className="icon-button" aria-label="Open settings" onClick={() => setSettingsOpen(true)}><MoreHorizontal size={22} /></button>
          </div>
        </header>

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
                const newDay = !previous || new Date(previous.createdAt).toDateString() !== new Date(message.createdAt).toDateString();
                const own = message.senderId === user._id;
                const reactions = message.reactions ?? [];
                const reactionSummary = summarizeReactions(reactions);
                const myReaction = reactions.find((reaction) => reaction.userId === user._id)?.emoji;
                const emojiClass = message.type === 'text' ? emojiMessageClass(message.text) : '';
                const emojiMotion = emojiClass ? emojiMotionClass(message.text, emojiClass, message.animateEmoji) : '';
                const messageKey = message.clientMessageId ?? message._id;
                return (
                  <div key={messageKey}>
                    {newDay && <div className="date-divider"><span>{initials(message.createdAt)}</span></div>}
                    <div className={`message-row ${own ? 'message-own' : 'message-theirs'}`}>
                      {!own && <Avatar user={partner} size="xs" className="message-avatar" />}
                      <article className={`message-bubble ${own ? 'bubble-own' : 'bubble-theirs'} ${message.pending ? 'bubble-pending' : ''}`}>
                        {message._id && message.type !== 'call' && <>
                          <div className={`message-tools ${reactionTarget === messageKey ? 'reaction-tools-open' : ''}`}>
                            {QUICK_REACTIONS.map((emoji) => <button key={emoji} aria-label={`React with ${emoji}`} onClick={() => { setReaction(message, emoji); setReactionTarget(null); }}>{emoji}</button>)}
                          </div>
                          <button className="mobile-reaction-toggle" aria-label="Choose a reaction" onClick={() => setReactionTarget((target) => target === messageKey ? null : messageKey)}><Smile size={13} /></button>
                        </>}
                        {message.type === 'call'
                          ? <div className="call-log-content">
                            <span className={`call-log-icon ${message.callStatus === 'missed' || message.callStatus === 'failed' ? 'call-log-missed' : ''}`}>
                              {message.callType === 'video' ? <Video size={17} /> : <PhoneCall size={17} />}
                            </span>
                            <span><strong>{callLogLabel(message)}</strong><small>{message.callStatus === 'missed' ? 'Give them a little ring back' : 'A private call between you two'}</small></span>
                          </div>
                          : message.type === 'image'
                          ? <button className="message-image-button" onClick={() => setImageViewer(message.imageUrl)} aria-label="Open shared image"><img src={message.imageUrl} alt="Shared in your conversation" loading="lazy" /></button>
                          : <p className={emojiClass}>{emojiClass
                            ? <span className={`emoji-motion-wrap ${emojiMotion}`}>{message.text}</span>
                            : message.text}</p>}
                        {message.text && message.type === 'image' && <p className="image-caption">{message.text}</p>}
                        {reactionSummary.length > 0 && <div className="reaction-list">{reactionSummary.map((reaction) => <button key={`${reaction.emoji}-${reaction.count}`} className={myReaction === reaction.emoji ? 'reaction-selected' : ''} aria-pressed={myReaction === reaction.emoji} aria-label={`React with ${reaction.emoji}, ${reaction.count} ${reaction.count === 1 ? 'reaction' : 'reactions'}`} onClick={() => setReaction(message, reaction.emoji)}><span className="reaction-emoji">{reaction.emoji}</span><span>{reaction.count}</span></button>)}</div>}
                        <div className={`message-meta ${own ? 'meta-own' : ''}`}><time>{timeLabel(message.createdAt)}</time>{own && (message.pending ? <span className="receipt-pending">Sending…</span> : message.failed ? <button className="message-retry" onClick={() => retryText(message)} disabled={!connected}>Retry</button> : message.status === 'read' ? <CheckCheck size={14} className="receipt-read" /> : message.status === 'delivered' ? <CheckCheck size={14} /> : <Check size={14} />)}</div>
                      </article>
                    </div>
                  </div>
                );
              })}
              {partnerTyping && <div className="message-row message-theirs typing-row"><Avatar user={partner} size="xs" /><span><i className="typing-dots"><b /><b /><b /></i></span></div>}
              <div ref={bottomRef} className="scroll-anchor" />
            </div>
          )}
        </section>

        {showScrollDown && <button className="scroll-down-button" aria-label="Scroll to latest message" onClick={() => bottomRef.current?.scrollIntoView({ behavior: 'smooth' })}><ArrowDown size={17} /></button>}

        <form className="composer-wrap" onSubmit={sendText}>
          <div className="composer-toolbar">
            <button type="button" className="composer-tool" aria-label="Attach image" onClick={() => fileRef.current?.click()}><Plus size={19} /></button>
            <input ref={fileRef} hidden type="file" accept="image/png,image/jpeg,image/webp,image/gif" onChange={chooseFile} />
            <button type="button" className={`composer-tool ${emojiOpen ? 'tool-active' : ''}`} aria-label="Open emoji picker" onClick={() => setEmojiOpen((value) => !value)}><Smile size={19} /></button>
            <div className="composer-hint">{connected ? 'A note, a thought, a little something…' : 'Waiting for connection…'}</div>
            <span className="composer-lock"><span /> JUST BETWEEN US</span>
          </div>
          {emojiOpen && <div className="emoji-popover"><Suspense fallback={<div className="emoji-loading"><span className="spinner small" /> Loading emoji…</div>}><EmojiPicker className="twotalk-emoji-picker" emojiStyle="native" theme={theme === 'daylight' ? 'light' : 'dark'} onEmojiClick={(emoji) => { updateTyping(text + emoji.emoji); textRef.current?.focus(); }} width={310} height={350} searchDisabled={false} skinTonesDisabled /></Suspense></div>}
          <div className="composer-input-row">
            <textarea
              ref={textRef}
              rows={1}
              enterKeyHint="send"
              value={text}
              onChange={(event) => {
                updateTyping(event.target.value);
                event.target.style.height = 'auto';
                event.target.style.height = `${Math.min(event.target.scrollHeight, 136)}px`;
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  sendText(event);
                }
                if (event.key === 'Escape') setEmojiOpen(false);
              }}
              placeholder="Write something lovely…"
              maxLength={5000}
              disabled={!connected}
              aria-label="Message"
            />
            <button type="submit" className="send-button" disabled={!text.trim() || !connected} aria-label="Send message"><Send size={17} /></button>
          </div>
          <div className="composer-bottom"><span>ENTER TO SEND <i>·</i> SHIFT + ENTER FOR A NEW LINE</span><span>{text.length > 0 ? `${text.length} / 5000` : <><span className="composer-heart">♡</span> MADE FOR TWO</>}</span></div>
        </form>

        <footer className="app-footer"><span>YOUR CONVERSATION, YOURS ALONE</span><span>✦</span><span>TWOTALK</span></footer>
      </div>

      <InstallPrompt />
      {callControls.call && <CallOverlay
        call={callControls.call}
        localStream={callControls.localStream}
        remoteStream={callControls.remoteStream}
        muted={callControls.muted}
        cameraEnabled={callControls.cameraEnabled}
        cameras={callControls.cameras}
        durationSeconds={callControls.durationSeconds}
        onAccept={callControls.acceptCall}
        onDecline={callControls.declineCall}
        onEnd={callControls.closeCall}
        onDismiss={callControls.dismissCall}
        onToggleMicrophone={callControls.toggleMicrophone}
        onToggleCamera={callControls.toggleCamera}
        onSwitchCamera={callControls.switchCamera}
      />}
      {settingsOpen && <SettingsDialog user={user} onClose={() => setSettingsOpen(false)} onUserUpdated={setUser} theme={theme} onThemeChange={setTheme} onLogout={handleLogout} />}
      {imagePreview && <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && uploadProgress === null) setImagePreview(null); }}>
        <section className="image-preview-card" role="dialog" aria-modal="true" aria-label="Preview image">
          <div className="dialog-heading"><div><span className="eyebrow">A LITTLE MOMENT</span><h2>Send a photo</h2></div><button className="icon-button quiet" aria-label="Cancel" disabled={uploadProgress !== null} onClick={() => setImagePreview(null)}><X size={20} /></button></div>
          <img className="image-preview" src={imagePreview.url} alt="Preview to send" />
          {uploadProgress !== null && <div className="upload-progress"><span style={{ width: `${uploadProgress}%` }} /></div>}
          <button className="button image-send-button" disabled={!connected || uploadProgress !== null} onClick={sendImage}>{uploadProgress !== null ? `Uploading ${uploadProgress}%…` : <><Send size={16} /> Send photo</>}</button>
          <small>JPG, PNG, WebP or GIF · up to 5 MB</small>
        </section>
      </div>}
      {imageViewer && <div className="image-viewer" onClick={() => setImageViewer(null)} role="presentation">
        <button className="icon-button viewer-close" aria-label="Close image" onClick={() => setImageViewer(null)}><X size={22} /></button>
        <a className="viewer-download" href={imageViewer.replace('/image/upload/', '/image/upload/fl_attachment/')} download onClick={(event) => event.stopPropagation()}>Download</a>
        <img src={imageViewer} alt="Shared full size" onClick={(event) => event.stopPropagation()} />
      </div>}
      {uploadProgress !== null && imagePreview && <div className="upload-status"><span className="spinner small" /> Uploading your photo · {uploadProgress}%</div>}
    </main>
  );
}
