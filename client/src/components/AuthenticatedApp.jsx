import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { io } from 'socket.io-client';
import toast from 'react-hot-toast';
import CallOverlay from './CallOverlay';
import ConversationSidebar from './ConversationSidebar';
import InstallPrompt from './InstallPrompt';
import NotificationOnboarding from './NotificationOnboarding';
import SyncPlayInvitationDialog from './SyncPlayInvitationDialog';
import WorkspaceNavigation from './WorkspaceNavigation';
import WorkspaceResizeHandle from './WorkspaceResizeHandle';
import { useAuth } from '../context/AuthContext';
import { AuthenticatedAppContext } from '../context/AuthenticatedAppContext';
import { StudyProvider } from '../context/StudyContext';
import useCall from '../hooks/useCall';
import useSyncPlay from '../hooks/useSyncPlay';
import { api, socketUrl } from '../services/api';
import { musicProviderAdapter } from '../utils/musicProviderAdapter';
import { getSavedTheme, THEMES } from '../utils/themes';
import { getPushDeviceId } from '../utils/pushNotifications';
import {
  clampConversationSidebarWidth,
  DEFAULT_CONVERSATION_SIDEBAR_WIDTH,
  getConversationSidebarWidthBounds
} from '../utils/conversationSidebarWidth';

const CONVERSATION_SIDEBAR_WIDTH_KEY = 'twotalk-conversation-sidebar-width';

function messageIsNewer(message, previous) {
  if (!previous) return true;
  const difference = new Date(message.createdAt).getTime() - new Date(previous.createdAt).getTime();
  return difference > 0 || (difference === 0 && String(message._id).localeCompare(String(previous._id)) > 0);
}

export default function AuthenticatedApp() {
  const { user, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const navigateRef = useRef(navigate);
  const activeConversationId = location.pathname.match(/^\/chat\/([^/]+)\/?$/)?.[1] ?? null;
  const isSettingsRoute = location.pathname === '/settings' || location.pathname.startsWith('/settings/');
  const isGroupsRoute = location.pathname === '/groups' || location.pathname.startsWith('/groups/');
  const isHomeRoute = location.pathname === '/';
  const hasActiveMainPage = !activeConversationId && !isHomeRoute;
  const [conversations, setConversations] = useState([]);
  const conversation = conversations.find((item) => String(item._id) === String(activeConversationId)) ?? null;
  const [conversationLoading, setConversationLoading] = useState(true);
  const [conversationError, setConversationError] = useState('');
  const [socket, setSocket] = useState(null);
  const [connected, setConnected] = useState(false);
  const [theme, setTheme] = useState(getSavedTheme);
  const [sidebarViewportWidth, setSidebarViewportWidth] = useState(() => window.innerWidth);
  const [conversationSidebarWidth, setConversationSidebarWidth] = useState(
    () => clampConversationSidebarWidth(DEFAULT_CONVERSATION_SIDEBAR_WIDTH, window.innerWidth)
  );
  const [sidebarWidthLoaded, setSidebarWidthLoaded] = useState(false);
  const [sidebarDragging, setSidebarDragging] = useState(false);
  const sidebarStorageErrorShown = useRef(false);
  const sidebarWidthBounds = useMemo(
    () => getConversationSidebarWidthBounds(sidebarViewportWidth),
    [sidebarViewportWidth]
  );
  const [chatPreferences, setChatPreferences] = useState({
    wallpaper: { type: 'default', value: '', customImageUrl: '' },
    messages: { enterToSend: true, linkPreviews: true, showTimestamps: true },
    media: { autoDownloadImages: true, autoDownloadVideos: false, autoDownloadDocuments: false, saveReceivedMedia: true }
  });
  const [chatPreferencesRevision, setChatPreferencesRevision] = useState(1);
  const [chatPreferencesLoaded, setChatPreferencesLoaded] = useState(false);
  const partner = conversation?.otherUser ?? null;
  const conversationRef = useRef(conversation);
  const conversationsRef = useRef(conversations);
  const activeConversationRef = useRef(activeConversationId);
  const seenIncomingIds = useRef(new Set());
  const readWithoutIncrementIds = useRef(new Set());
  const hiddenMessageIds = useRef(new Set());
  const conversationReadVersion = useRef(0);

  conversationRef.current = conversation;
  conversationsRef.current = conversations;
  activeConversationRef.current = activeConversationId;
  navigateRef.current = navigate;

  useEffect(() => {
    try {
      const savedWidth = window.localStorage.getItem(CONVERSATION_SIDEBAR_WIDTH_KEY);
      if (savedWidth !== null && savedWidth.trim() !== '') {
        setConversationSidebarWidth(
          clampConversationSidebarWidth(savedWidth, window.innerWidth)
        );
      }
    } catch (error) {
      toast.error(`The conversation list width could not be restored: ${error.message}`);
    } finally {
      setSidebarWidthLoaded(true);
    }
  }, []);

  useEffect(() => {
    const updateViewportWidth = () => setSidebarViewportWidth(window.innerWidth);
    window.addEventListener('resize', updateViewportWidth);
    return () => window.removeEventListener('resize', updateViewportWidth);
  }, []);

  useEffect(() => {
    setConversationSidebarWidth((currentWidth) => (
      clampConversationSidebarWidth(currentWidth, sidebarViewportWidth)
    ));
  }, [sidebarViewportWidth]);

  useEffect(() => {
    if (!sidebarWidthLoaded) return;
    try {
      window.localStorage.setItem(
        CONVERSATION_SIDEBAR_WIDTH_KEY,
        String(conversationSidebarWidth)
      );
    } catch (error) {
      if (!sidebarStorageErrorShown.current) {
        toast.error(`The conversation list width could not be saved: ${error.message}`);
        sidebarStorageErrorShown.current = true;
      }
    }
  }, [conversationSidebarWidth, sidebarWidthLoaded]);

  useEffect(() => {
    let active = true;
    api.get('/preferences/me')
      .then(({ preferences }) => {
        if (!active) return;
        setChatPreferences(preferences.chat);
        setChatPreferencesRevision(preferences.revision ?? 1);
        setChatPreferencesLoaded(true);
      })
      .catch(() => {
        if (active) setChatPreferencesLoaded(false);
      });
    return () => { active = false; };
  }, []);

  const refreshConversation = useCallback(async () => {
    setConversationLoading(true);
    setConversationError('');
    try {
      const { conversations = [] } = await api.get('/conversations');
      const previousById = new Map(conversationsRef.current.map((item) => [String(item._id), item]));
      const refreshed = conversations.map((item) => {
        const previous = previousById.get(String(item._id));
        if (!previous) return item;
        const cutoff = [item.historyCutoffAt, previous.historyCutoffAt]
          .filter(Boolean)
          .map((value) => new Date(value))
          .reduce((latest, value) => value > latest ? value : latest, new Date(0));
        const latestMessage = [item.lastMessage, previous.lastMessage]
          .filter((message) => message
            && !hiddenMessageIds.current.has(message._id)
            && (!cutoff.getTime() || new Date(message.createdAt) > cutoff))
          .reduce((latest, message) => !latest || messageIsNewer(message, latest) ? message : latest, null);
        const currentMessageIsLatest = latestMessage && previous.lastMessage?._id === latestMessage._id;
        return {
          ...item,
          lastMessage: latestMessage,
          lastMessageAt: latestMessage?.createdAt ?? null,
          historyCutoffAt: cutoff.getTime() ? cutoff : null,
          historyHidden: latestMessage ? false : Boolean(item.historyHidden || previous.historyHidden),
          unreadCount: currentMessageIsLatest ? previous.unreadCount : item.unreadCount
        };
      });
      setConversations(refreshed);
      return refreshed;
    } catch (error) {
      setConversationError(error.message);
      throw error;
    } finally {
      setConversationLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    refreshConversation().catch((error) => {
      if (active) toast.error(error.message);
    });
    return () => { active = false; };
  }, [refreshConversation, user._id]);

  const updateLatestMessage = useCallback((message) => {
    const conversationId = String(message.conversationId);
    if (!conversationsRef.current.some((item) => String(item._id) === conversationId)) {
      refreshConversation().catch((error) => toast.error(error.message));
      return;
    }
    setConversations((current) => current.map((item) => {
      if (String(item._id) !== conversationId) return item;
      if (item.historyCutoffAt && new Date(message.createdAt) <= new Date(item.historyCutoffAt)) return item;
      if (!messageIsNewer(message, item.lastMessage)) return item;
      return { ...item, lastMessage: message, lastMessageAt: message.createdAt, historyHidden: false };
    }));
  }, [refreshConversation]);

  const startConversation = useCallback(async (userId) => {
    const { conversation: started } = await api.post('/conversations', { userId });
    await refreshConversation();
    navigate(`/chat/${started._id}`);
    return started;
  }, [navigate, refreshConversation]);

  const markMessageRead = useCallback(async (messageId) => {
    const result = await api.patch(`/messages/${messageId}/read`, {});
    if (!result.changed) readWithoutIncrementIds.current.delete(messageId);
    return result;
  }, []);

  const markConversationRead = useCallback(async (conversationId) => {
    const requestVersion = conversationReadVersion.current;
    const result = await api.patch(`/conversations/${conversationId}/read`, {});
    if (result.markedCount > 0 && conversationReadVersion.current === requestVersion) {
      setConversations((current) => current.map((item) => String(item._id) === String(conversationId)
        ? { ...item, unreadCount: 0 }
        : item));
    }
    return result;
  }, []);

  useEffect(() => {
    let deviceId = null;
    try {
      deviceId = getPushDeviceId();
    } catch {
      toast.error('Active notification suppression is unavailable on this device.');
    }
    const connection = io(socketUrl(), {
      auth: deviceId ? { deviceId } : {},
      withCredentials: true,
      reconnection: true,
      reconnectionAttempts: Infinity
    });
    setSocket(connection);

    const updateLastMessageStatus = (messageId, status) => setConversations((current) => current.map((item) => (
      item.lastMessage?._id === messageId
        ? { ...item, lastMessage: { ...item.lastMessage, status } }
        : item
    )));
    const onConnect = () => setConnected(true);
    const onDisconnect = () => {
      setConnected(false);
    };
    const onConnectError = (error) => {
      setConnected(false);
      if (error.message.includes('Unauthorized') || error.message.includes('expired')) {
        toast.error('Your session expired. Please sign in again.');
        logout().catch((logoutError) => toast.error(logoutError.message));
      }
    };
    const onIncomingMessage = (message) => {
      const current = conversationsRef.current.find((item) => String(item._id) === String(message.conversationId));
      if (message._id && hiddenMessageIds.current.has(message._id)) return;
      if (current?.historyCutoffAt && new Date(message.createdAt) <= new Date(current.historyCutoffAt)) return;
      updateLatestMessage(message);
      if (message.senderId === user._id || !message._id) return;
      if (seenIncomingIds.current.has(message._id)) return;
      seenIncomingIds.current.add(message._id);
      if (seenIncomingIds.current.size > 2000) {
        seenIncomingIds.current.delete(seenIncomingIds.current.values().next().value);
      }

      const chatIsVisible = current
        && activeConversationRef.current === String(message.conversationId)
        && document.visibilityState === 'visible';
      if (chatIsVisible) {
        readWithoutIncrementIds.current.add(message._id);
        if (readWithoutIncrementIds.current.size > 2000) {
          readWithoutIncrementIds.current.delete(readWithoutIncrementIds.current.values().next().value);
        }
        markMessageRead(message._id).catch((error) => {
          readWithoutIncrementIds.current.delete(message._id);
          setConversations((items) => items.map((item) => String(item._id) === String(message.conversationId)
            ? { ...item, unreadCount: item.unreadCount + 1 }
            : item));
          toast.error(error.message);
        });
      } else {
        setConversations((items) => items.map((item) => String(item._id) === String(message.conversationId)
          ? { ...item, unreadCount: item.unreadCount + 1 }
          : item));
      }
    };
    const onMessageRead = ({ conversationId, messageId, readerId, status }) => {
      updateLastMessageStatus(messageId, status);
      if (hiddenMessageIds.current.has(messageId)) return;
      if (readerId !== user._id) return;
      const readWasNotCounted = readWithoutIncrementIds.current.delete(messageId);
      if (readWasNotCounted) return;
      setConversations((current) => current.map((item) => String(item._id) === String(conversationId)
        ? { ...item, unreadCount: Math.max(0, item.unreadCount - 1) }
        : item));
    };
    const onConversationRead = ({ conversationId, readerId }) => {
      if (readerId === user._id && String(conversationRef.current?._id) === String(conversationId)) {
        conversationReadVersion.current += 1;
      }
      setConversations((current) => current.map((item) => {
        if (String(item._id) !== String(conversationId)) return item;
        return {
          ...item,
          unreadCount: readerId === user._id ? 0 : item.unreadCount,
          lastMessage: item.lastMessage && item.lastMessage.senderId !== readerId
            ? { ...item.lastMessage, status: 'read' }
            : item.lastMessage
        };
      }));
    };
    const onMessageDelivered = ({ messageId, status }) => updateLastMessageStatus(messageId, status);
    const onMessageEdited = (message) => {
      setConversations((current) => current.map((item) => (
        String(item._id) === String(message.conversationId) && item.lastMessage?._id === message._id
          ? { ...item, lastMessage: { ...item.lastMessage, ...message } }
          : item
      )));
    };
    const refreshAfterDeletion = () => {
      refreshConversation().catch((error) => toast.error(error.message));
    };
    const onMessageHiddenForUser = ({ conversationId, messageId, userId: affectedUserId, senderId, status }) => {
      if (affectedUserId !== user._id) return;
      hiddenMessageIds.current.add(messageId);
      if (hiddenMessageIds.current.size > 2000) {
        hiddenMessageIds.current.delete(hiddenMessageIds.current.values().next().value);
      }
      setConversations((current) => current.map((item) => String(item._id) === String(conversationId)
        ? {
          ...item,
          lastMessage: item.lastMessage?._id === messageId ? null : item.lastMessage,
          lastMessageAt: item.lastMessage?._id === messageId ? null : item.lastMessageAt,
          unreadCount: senderId !== user._id && status !== 'read'
            ? Math.max(0, item.unreadCount - 1)
            : item.unreadCount
        }
        : item));
      refreshAfterDeletion();
    };
    const onMessageDeletedForBoth = ({ conversationId, messageId, senderId, status }) => {
      hiddenMessageIds.current.add(messageId);
      if (hiddenMessageIds.current.size > 2000) {
        hiddenMessageIds.current.delete(hiddenMessageIds.current.values().next().value);
      }
      setConversations((current) => current.map((item) => String(item._id) === String(conversationId)
        ? {
          ...item,
          lastMessage: item.lastMessage?._id === messageId ? null : item.lastMessage,
          lastMessageAt: item.lastMessage?._id === messageId ? null : item.lastMessageAt,
          unreadCount: senderId !== user._id && status !== 'read'
            ? Math.max(0, item.unreadCount - 1)
            : item.unreadCount
        }
        : item));
      refreshAfterDeletion();
    };
    const onConversationHistoryHidden = ({ conversationId, userId: affectedUserId, cutoffAt }) => {
      if (affectedUserId !== user._id) return;
      const current = conversationsRef.current.find((item) => String(item._id) === String(conversationId));
      if (!current || String(current._id) !== String(conversationId)) return;
      const cutoff = new Date(cutoffAt);
      const nextCutoff = current.historyCutoffAt && new Date(current.historyCutoffAt) > cutoff
        ? current.historyCutoffAt
        : cutoffAt;
      const latestRemains = current.lastMessage && new Date(current.lastMessage.createdAt) > new Date(nextCutoff);
      setConversations((items) => items.map((value) => String(value._id) === String(conversationId)
        ? {
          ...value,
          historyCutoffAt: nextCutoff,
          historyHidden: !latestRemains,
          lastMessage: latestRemains ? value.lastMessage : null,
          lastMessageAt: latestRemains ? value.lastMessageAt : null,
          unreadCount: 0
        }
        : value));
      if (!latestRemains && activeConversationRef.current === String(conversationId)) navigateRef.current('/');
    };
    const onConversationHistoryCleared = ({ conversationId, cutoffAt }) => {
      const current = conversationsRef.current.find((item) => String(item._id) === String(conversationId));
      if (!current || String(current._id) !== String(conversationId)) return;
      const cutoff = new Date(cutoffAt);
      const nextCutoff = current.historyCutoffAt && new Date(current.historyCutoffAt) > cutoff
        ? current.historyCutoffAt
        : cutoffAt;
      const latestRemains = current.lastMessage && new Date(current.lastMessage.createdAt) > new Date(nextCutoff);
      const sharedClearSupersedesPersonalClear = !current.historyCutoffAt
        || cutoff >= new Date(current.historyCutoffAt);
      setConversations((items) => items.map((value) => String(value._id) === String(conversationId)
        ? {
          ...value,
          historyCutoffAt: nextCutoff,
          historyHidden: Boolean(!latestRemains && !sharedClearSupersedesPersonalClear && value.historyHidden),
          lastMessage: latestRemains ? value.lastMessage : null,
          lastMessageAt: latestRemains ? value.lastMessageAt : null,
          unreadCount: 0
        }
        : value));
    };
    const onUserPresenceUpdated = ({ userId, isOnline, lastSeen }) => {
      setConversations((current) => current.map((item) => item.otherUser?._id === userId
        ? { ...item, otherUser: { ...item.otherUser, isOnline, lastSeen } }
        : item));
    };
    const onUserProfileUpdated = ({ userId }) => {
      window.dispatchEvent(new CustomEvent('twotalk:profile-updated', { detail: { userId } }));
      refreshConversation().catch((error) => toast.error(error.message));
    };

    connection.on('connect', onConnect);
    connection.on('disconnect', onDisconnect);
    connection.on('connect_error', onConnectError);
    connection.on('message_sent', updateLatestMessage);
    connection.on('receive_message', onIncomingMessage);
    connection.on('message_read', onMessageRead);
    connection.on('conversation_read', onConversationRead);
    connection.on('message_delivered', onMessageDelivered);
    connection.on('message_edited', onMessageEdited);
    connection.on('call:log', updateLatestMessage);
    connection.on('message_hidden_for_user', onMessageHiddenForUser);
    connection.on('message_deleted_for_both', onMessageDeletedForBoth);
    connection.on('conversation_history_hidden', onConversationHistoryHidden);
    connection.on('conversation_history_cleared', onConversationHistoryCleared);
    connection.on('user_presence_updated', onUserPresenceUpdated);
    connection.on('user_profile_updated', onUserProfileUpdated);

    return () => {
      connection.off('connect', onConnect);
      connection.off('disconnect', onDisconnect);
      connection.off('connect_error', onConnectError);
      connection.off('message_sent', updateLatestMessage);
      connection.off('receive_message', onIncomingMessage);
      connection.off('message_read', onMessageRead);
      connection.off('conversation_read', onConversationRead);
      connection.off('message_delivered', onMessageDelivered);
      connection.off('message_edited', onMessageEdited);
      connection.off('call:log', updateLatestMessage);
      connection.off('message_hidden_for_user', onMessageHiddenForUser);
      connection.off('message_deleted_for_both', onMessageDeletedForBoth);
      connection.off('conversation_history_hidden', onConversationHistoryHidden);
      connection.off('conversation_history_cleared', onConversationHistoryCleared);
      connection.off('user_presence_updated', onUserPresenceUpdated);
      connection.off('user_profile_updated', onUserProfileUpdated);
      connection.disconnect();
      setSocket((current) => current === connection ? null : current);
      setConnected(false);
      seenIncomingIds.current.clear();
      readWithoutIncrementIds.current.clear();
      hiddenMessageIds.current.clear();
    };
  }, [logout, markMessageRead, refreshConversation, updateLatestMessage, user._id]);

  useEffect(() => {
    if (!socket || !connected || !activeConversationId) return undefined;
    socket.timeout(10_000).emit('join_conversation', { conversationId: activeConversationId }, (error, result) => {
      if (error || result?.error) toast.error(result?.error ?? 'Unable to join this conversation.');
    });
    return () => {
      if (socket.connected) socket.emit('leave_conversation', { conversationId: activeConversationId });
    };
  }, [activeConversationId, connected, socket]);

  useEffect(() => {
    if (!socket || !connected) return undefined;
    const updateActiveState = () => {
      socket.emit('active_state', {
        conversationId: activeConversationId,
        visible: document.visibilityState === 'visible' && document.hasFocus()
      });
    };
    updateActiveState();
    document.addEventListener('visibilitychange', updateActiveState);
    window.addEventListener('focus', updateActiveState);
    window.addEventListener('blur', updateActiveState);
    return () => {
      document.removeEventListener('visibilitychange', updateActiveState);
      window.removeEventListener('focus', updateActiveState);
      window.removeEventListener('blur', updateActiveState);
      if (socket.connected) {
        socket.emit('active_state', { conversationId: null, visible: false });
      }
    };
  }, [activeConversationId, connected, socket]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('twotalk-theme', theme);
    const themeColor = THEMES.find((option) => option.id === theme)?.color;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', themeColor ?? '#101118');
  }, [theme]);

  useEffect(() => {
    const viewport = window.visualViewport;
    const updateViewport = () => {
      document.documentElement.style.setProperty(
        '--visual-viewport-height',
        `${Math.round(viewport?.height ?? window.innerHeight)}px`
      );
      document.documentElement.style.setProperty(
        '--visual-viewport-top',
        `${Math.round(viewport?.offsetTop ?? 0)}px`
      );
    };
    updateViewport();
    viewport?.addEventListener('resize', updateViewport);
    viewport?.addEventListener('scroll', updateViewport);
    window.addEventListener('resize', updateViewport);
    return () => {
      viewport?.removeEventListener('resize', updateViewport);
      viewport?.removeEventListener('scroll', updateViewport);
      window.removeEventListener('resize', updateViewport);
      document.documentElement.style.removeProperty('--visual-viewport-height');
      document.documentElement.style.removeProperty('--visual-viewport-top');
    };
  }, []);

  const unreadCount = conversations.reduce((total, item) => total + item.unreadCount, 0);
  useEffect(() => {
    document.title = unreadCount ? `(${unreadCount}) TwoTalk` : 'TwoTalk';
    return () => { document.title = 'TwoTalk'; };
  }, [unreadCount]);

  useEffect(() => {
    const markVisibleChatRead = () => {
      const current = conversationRef.current;
      const activeId = activeConversationRef.current;
      if (document.visibilityState === 'visible' && current && activeId === String(current._id)) {
        markConversationRead(activeId).catch((error) => toast.error(error.message));
      }
    };
    document.addEventListener('visibilitychange', markVisibleChatRead);
    return () => document.removeEventListener('visibilitychange', markVisibleChatRead);
  }, [markConversationRead]);

  const callControls = useCall(socket, partner);
  const syncPlay = useSyncPlay(socket, connected, String(user._id));
  const activeCallId = callControls.call?.callId ?? callControls.call?.requestId ?? null;
  const activeCallStatus = callControls.call?.status ?? null;
  useEffect(() => {
    if (!activeCallId || !['preparing', 'ringing', 'connected'].includes(activeCallStatus)) return undefined;
    const pauseMusicForCall = () => {
      if (!musicProviderAdapter.getPlaybackState().isPlaying) return;
      musicProviderAdapter.pause().catch(() => {
        toast.error('Apple Music could not pause for the call. Pause playback before continuing.');
      });
    };
    pauseMusicForCall();
    return musicProviderAdapter.subscribe(pauseMusicForCall);
  }, [activeCallId, activeCallStatus]);
  const [syncPlayInviteBusy, setSyncPlayInviteBusy] = useState(false);
  const incomingSyncPlayInvitation = syncPlay.incomingInvitations[0] ?? null;
  const invitationConversation = incomingSyncPlayInvitation
    ? conversations.find((item) => String(item._id) === incomingSyncPlayInvitation.conversationId)
    : null;
  const handleAcceptSyncPlayInvitation = useCallback(async () => {
    setSyncPlayInviteBusy(true);
    try {
      const session = await syncPlay.accept(incomingSyncPlayInvitation.sessionId);
      navigate(`/chat/${session.conversationId}`);
    } catch (error) {
      toast.error(error.message);
    } finally {
      setSyncPlayInviteBusy(false);
    }
  }, [incomingSyncPlayInvitation, navigate, syncPlay.accept]);
  const handleDeclineSyncPlayInvitation = useCallback(async () => {
    setSyncPlayInviteBusy(true);
    try {
      await syncPlay.decline(incomingSyncPlayInvitation.sessionId);
    } catch (error) {
      toast.error(error.message);
    } finally {
      setSyncPlayInviteBusy(false);
    }
  }, [incomingSyncPlayInvitation, syncPlay.decline]);
  const openSettings = useCallback(() => navigate('/settings', {
    state: { returnTo: location.pathname.startsWith('/settings') ? '/' : location.pathname }
  }), [location.pathname, navigate]);
  const contextValue = useMemo(() => ({
    conversation,
    conversations,
    conversationLoading,
    conversationError,
    refreshConversation,
    startConversation,
    updateLatestMessage,
    markConversationRead,
    socket,
    connected,
    activeConversationId,
    theme,
    setTheme,
    chatPreferences,
    setChatPreferences,
    chatPreferencesRevision,
    setChatPreferencesRevision,
    chatPreferencesLoaded,
    openSettings,
    callControls,
    syncPlay
  }), [
    conversation,
    conversations,
    conversationLoading,
    conversationError,
    refreshConversation,
    startConversation,
    updateLatestMessage,
    markConversationRead,
    socket,
    connected,
    activeConversationId,
    theme,
    chatPreferences,
    chatPreferencesRevision,
    chatPreferencesLoaded,
    openSettings,
    callControls,
    syncPlay
  ]);

  return (
    <AuthenticatedAppContext.Provider value={contextValue}>
      <StudyProvider>
        <div
          className={`authenticated-layout ${activeConversationId ? 'has-active-chat' : ''} ${isSettingsRoute ? 'has-active-settings' : ''} ${isGroupsRoute ? 'has-full-workspace' : ''} ${isHomeRoute ? 'has-active-home' : ''} ${hasActiveMainPage ? 'has-active-page' : ''} ${sidebarDragging ? 'is-resizing-sidebar' : ''}`}
          style={{ '--conversation-sidebar-width': `${conversationSidebarWidth}px` }}
        >
          <WorkspaceNavigation />
          {!isGroupsRoute && <ConversationSidebar />}
          {!isGroupsRoute && <WorkspaceResizeHandle
            width={conversationSidebarWidth}
            minWidth={sidebarWidthBounds.min}
            maxWidth={sidebarWidthBounds.max}
            onResize={(width) => setConversationSidebarWidth(
              clampConversationSidebarWidth(width, sidebarViewportWidth)
            )}
            onDraggingChange={setSidebarDragging}
          />}
          <main className="workspace-main" id="main-workspace">
            <Outlet context={contextValue} />
          </main>
        </div>
        <InstallPrompt />
        <NotificationOnboarding userId={String(user._id)} />
        <SyncPlayInvitationDialog
          invitation={callControls.call ? null : incomingSyncPlayInvitation}
          inviterName={invitationConversation?.otherUser?.displayName ?? 'Your contact'}
          busy={syncPlayInviteBusy}
          onAccept={handleAcceptSyncPlayInvitation}
          onDecline={handleDeclineSyncPlayInvitation}
        />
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
      </StudyProvider>
    </AuthenticatedAppContext.Provider>
  );
}
