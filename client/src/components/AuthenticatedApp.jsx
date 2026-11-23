import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { io } from 'socket.io-client';
import toast from 'react-hot-toast';
import CallOverlay from './CallOverlay';
import InstallPrompt from './InstallPrompt';
import SettingsDialog from './SettingsDialog';
import { useAuth } from '../context/AuthContext';
import { AuthenticatedAppContext } from '../context/AuthenticatedAppContext';
import useCall from '../hooks/useCall';
import { api, socketUrl } from '../services/api';
import { getSavedTheme, THEMES } from '../utils/themes';

function messageIsNewer(message, previous) {
  if (!previous) return true;
  const difference = new Date(message.createdAt).getTime() - new Date(previous.createdAt).getTime();
  return difference > 0 || (difference === 0 && String(message._id).localeCompare(String(previous._id)) > 0);
}

export default function AuthenticatedApp() {
  const { user, setUser, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [conversation, setConversation] = useState(null);
  const [conversationLoading, setConversationLoading] = useState(true);
  const [conversationError, setConversationError] = useState('');
  const [accountMessagingUnavailable, setAccountMessagingUnavailable] = useState(false);
  const [socket, setSocket] = useState(null);
  const [connected, setConnected] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [theme, setTheme] = useState(getSavedTheme);
  const partner = conversation?.otherUser ?? null;
  const conversationRef = useRef(conversation);
  const activeConversationId = location.pathname.match(/^\/chat\/([^/]+)\/?$/)?.[1] ?? null;
  const activeConversationRef = useRef(activeConversationId);
  const partnerRef = useRef(partner);
  const seenIncomingIds = useRef(new Set());
  const readWithoutIncrementIds = useRef(new Set());
  const hiddenMessageIds = useRef(new Set());
  const conversationReadVersion = useRef(0);

  conversationRef.current = conversation;
  activeConversationRef.current = activeConversationId;
  partnerRef.current = partner;

  const refreshConversation = useCallback(async () => {
    setConversationLoading(true);
    setConversationError('');
    setAccountMessagingUnavailable(false);
    try {
      const { conversations = [] } = await api.get('/conversations');
      const refreshed = conversations[0] ?? null;
      const previous = conversationRef.current;
      let current = refreshed;
      if (refreshed && previous && String(refreshed._id) === String(previous._id)) {
        const cutoff = [refreshed.historyCutoffAt, previous.historyCutoffAt]
          .filter(Boolean)
          .map((value) => new Date(value))
          .reduce((latest, value) => value > latest ? value : latest, new Date(0));
        const latestMessage = [refreshed.lastMessage, previous.lastMessage]
          .filter((message) => message
            && !hiddenMessageIds.current.has(message._id)
            && (!cutoff.getTime() || new Date(message.createdAt) > cutoff))
          .reduce((latest, message) => !latest || messageIsNewer(message, latest) ? message : latest, null);
        const currentMessageIsLatest = latestMessage && previous.lastMessage?._id === latestMessage._id;
        current = {
          ...refreshed,
          lastMessage: latestMessage,
          lastMessageAt: latestMessage?.createdAt ?? null,
          historyCutoffAt: cutoff.getTime() ? cutoff : null,
          historyHidden: latestMessage ? false : Boolean(refreshed.historyHidden || previous.historyHidden),
          unreadCount: currentMessageIsLatest ? previous.unreadCount : refreshed.unreadCount
        };
      }
      setConversation(current);
      return current;
    } catch (error) {
      const isNewAccount = error.status === 404 && error.message === 'Conversation not found.';
      setAccountMessagingUnavailable(isNewAccount);
      setConversationError(isNewAccount
        ? 'Your account is ready. Private messaging for newly registered accounts will be enabled in a later phase.'
        : error.message);
      throw error;
    } finally {
      setConversationLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    refreshConversation().catch((error) => {
      if (active && !(error.status === 404 && error.message === 'Conversation not found.')) {
        toast.error(error.message);
      }
    });
    return () => { active = false; };
  }, [refreshConversation, user._id]);

  const updateLatestMessage = useCallback((message) => {
    setConversation((current) => {
      if (!current || String(current._id) !== String(message.conversationId)) return current;
      if (current.historyCutoffAt && new Date(message.createdAt) <= new Date(current.historyCutoffAt)) return current;
      if (!messageIsNewer(message, current.lastMessage)) return current;
      return { ...current, lastMessage: message, lastMessageAt: message.createdAt, historyHidden: false };
    });
  }, []);

  const markMessageRead = useCallback(async (messageId) => {
    const result = await api.patch(`/messages/${messageId}/read`, {});
    if (!result.changed) readWithoutIncrementIds.current.delete(messageId);
    return result;
  }, []);

  const markConversationRead = useCallback(async (conversationId) => {
    const requestVersion = conversationReadVersion.current;
    const result = await api.patch(`/conversations/${conversationId}/read`, {});
    if (result.markedCount > 0 && conversationReadVersion.current === requestVersion) {
      setConversation((current) => current && String(current._id) === String(conversationId)
        ? { ...current, unreadCount: 0 }
        : current);
    }
    return result;
  }, []);

  useEffect(() => {
    if (!conversation?._id) return undefined;
    const connection = io(socketUrl(), {
      withCredentials: true,
      reconnection: true,
      reconnectionAttempts: Infinity
    });
    setSocket(connection);

    const updateLastMessageStatus = (messageId, status) => {
      setConversation((current) => current?.lastMessage?._id === messageId
        ? { ...current, lastMessage: { ...current.lastMessage, status } }
        : current);
    };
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
      const current = conversationRef.current;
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
        && activeConversationRef.current === String(current._id)
        && document.visibilityState === 'visible';
      if (chatIsVisible) {
        readWithoutIncrementIds.current.add(message._id);
        if (readWithoutIncrementIds.current.size > 2000) {
          readWithoutIncrementIds.current.delete(readWithoutIncrementIds.current.values().next().value);
        }
        markMessageRead(message._id).catch((error) => {
          readWithoutIncrementIds.current.delete(message._id);
          setConversation((value) => value && String(value._id) === String(message.conversationId)
            ? { ...value, unreadCount: value.unreadCount + 1 }
            : value);
          toast.error(error.message);
        });
      } else {
        setConversation((value) => value && String(value._id) === String(message.conversationId)
          ? { ...value, unreadCount: value.unreadCount + 1 }
          : value);
        if (document.visibilityState === 'hidden' && 'Notification' in window && Notification.permission === 'granted') {
          new Notification(partnerRef.current?.displayName ?? 'New message', {
            body: message.type === 'image' ? 'Sent you a photo' : message.text,
            icon: '/icons/icon-192.svg',
            tag: message._id
          });
        }
      }
    };
    const onMessageRead = ({ messageId, readerId, status }) => {
      updateLastMessageStatus(messageId, status);
      if (hiddenMessageIds.current.has(messageId)) return;
      if (readerId !== user._id) return;
      const readWasNotCounted = readWithoutIncrementIds.current.delete(messageId);
      if (readWasNotCounted) return;
      setConversation((current) => current
        ? { ...current, unreadCount: Math.max(0, current.unreadCount - 1) }
        : current);
    };
    const onConversationRead = ({ conversationId, readerId }) => {
      if (readerId === user._id && String(conversationRef.current?._id) === String(conversationId)) {
        conversationReadVersion.current += 1;
      }
      if (readerId === user._id) {
        setConversation((current) => current && String(current._id) === String(conversationId)
          ? { ...current, unreadCount: 0 }
          : current);
      }
      setConversation((current) => current?.lastMessage
        && String(current._id) === String(conversationId)
        && current.lastMessage.senderId !== readerId
        ? { ...current, lastMessage: { ...current.lastMessage, status: 'read' } }
        : current);
    };
    const onMessageDelivered = ({ messageId, status }) => updateLastMessageStatus(messageId, status);
    const refreshAfterDeletion = () => {
      refreshConversation().catch((error) => toast.error(error.message));
    };
    const onMessageHiddenForUser = ({ conversationId, messageId, userId: affectedUserId, senderId, status }) => {
      if (affectedUserId !== user._id) return;
      hiddenMessageIds.current.add(messageId);
      if (hiddenMessageIds.current.size > 2000) {
        hiddenMessageIds.current.delete(hiddenMessageIds.current.values().next().value);
      }
      if (String(conversationRef.current?._id) !== String(conversationId)) return;
      setConversation((current) => current && String(current._id) === String(conversationId)
        ? {
          ...current,
          lastMessage: current.lastMessage?._id === messageId ? null : current.lastMessage,
          lastMessageAt: current.lastMessage?._id === messageId ? null : current.lastMessageAt,
          unreadCount: senderId !== user._id && status !== 'read'
            ? Math.max(0, current.unreadCount - 1)
            : current.unreadCount
        }
        : current);
      refreshAfterDeletion();
    };
    const onMessageDeletedForBoth = ({ conversationId, messageId, senderId, status }) => {
      hiddenMessageIds.current.add(messageId);
      if (hiddenMessageIds.current.size > 2000) {
        hiddenMessageIds.current.delete(hiddenMessageIds.current.values().next().value);
      }
      if (String(conversationRef.current?._id) !== String(conversationId)) return;
      setConversation((current) => current && String(current._id) === String(conversationId)
        ? {
          ...current,
          lastMessage: current.lastMessage?._id === messageId ? null : current.lastMessage,
          lastMessageAt: current.lastMessage?._id === messageId ? null : current.lastMessageAt,
          unreadCount: senderId !== user._id && status !== 'read'
            ? Math.max(0, current.unreadCount - 1)
            : current.unreadCount
        }
        : current);
      refreshAfterDeletion();
    };
    const onConversationHistoryHidden = ({ conversationId, userId: affectedUserId, cutoffAt }) => {
      if (affectedUserId !== user._id) return;
      const current = conversationRef.current;
      if (!current || String(current._id) !== String(conversationId)) return;
      const cutoff = new Date(cutoffAt);
      const nextCutoff = current.historyCutoffAt && new Date(current.historyCutoffAt) > cutoff
        ? current.historyCutoffAt
        : cutoffAt;
      const latestRemains = current.lastMessage && new Date(current.lastMessage.createdAt) > new Date(nextCutoff);
      setConversation((value) => value && String(value._id) === String(conversationId)
        ? {
          ...value,
          historyCutoffAt: nextCutoff,
          historyHidden: !latestRemains,
          lastMessage: latestRemains ? value.lastMessage : null,
          lastMessageAt: latestRemains ? value.lastMessageAt : null,
          unreadCount: 0
        }
        : value);
      if (!latestRemains && activeConversationRef.current === String(conversationId)) navigate('/');
    };
    const onConversationHistoryCleared = ({ conversationId, cutoffAt }) => {
      const current = conversationRef.current;
      if (!current || String(current._id) !== String(conversationId)) return;
      const cutoff = new Date(cutoffAt);
      const nextCutoff = current.historyCutoffAt && new Date(current.historyCutoffAt) > cutoff
        ? current.historyCutoffAt
        : cutoffAt;
      const latestRemains = current.lastMessage && new Date(current.lastMessage.createdAt) > new Date(nextCutoff);
      const sharedClearSupersedesPersonalClear = !current.historyCutoffAt
        || cutoff >= new Date(current.historyCutoffAt);
      setConversation((value) => value && String(value._id) === String(conversationId)
        ? {
          ...value,
          historyCutoffAt: nextCutoff,
          historyHidden: Boolean(!latestRemains && !sharedClearSupersedesPersonalClear && value.historyHidden),
          lastMessage: latestRemains ? value.lastMessage : null,
          lastMessageAt: latestRemains ? value.lastMessageAt : null,
          unreadCount: 0
        }
        : value);
    };
    const onUserOnline = ({ userId }) => {
      setConversation((current) => current?.otherUser?._id === userId
        ? { ...current, otherUser: { ...current.otherUser, isOnline: true } }
        : current);
    };
    const onUserOffline = ({ userId, lastSeen }) => {
      setConversation((current) => current?.otherUser?._id === userId
        ? { ...current, otherUser: { ...current.otherUser, isOnline: false, lastSeen } }
        : current);
    };

    connection.on('connect', onConnect);
    connection.on('disconnect', onDisconnect);
    connection.on('connect_error', onConnectError);
    connection.on('message_sent', updateLatestMessage);
    connection.on('receive_message', onIncomingMessage);
    connection.on('message_read', onMessageRead);
    connection.on('conversation_read', onConversationRead);
    connection.on('message_delivered', onMessageDelivered);
    connection.on('call:log', updateLatestMessage);
    connection.on('message_hidden_for_user', onMessageHiddenForUser);
    connection.on('message_deleted_for_both', onMessageDeletedForBoth);
    connection.on('conversation_history_hidden', onConversationHistoryHidden);
    connection.on('conversation_history_cleared', onConversationHistoryCleared);
    connection.on('user_online', onUserOnline);
    connection.on('user_offline', onUserOffline);

    return () => {
      connection.off('connect', onConnect);
      connection.off('disconnect', onDisconnect);
      connection.off('connect_error', onConnectError);
      connection.off('message_sent', updateLatestMessage);
      connection.off('receive_message', onIncomingMessage);
      connection.off('message_read', onMessageRead);
      connection.off('conversation_read', onConversationRead);
      connection.off('message_delivered', onMessageDelivered);
      connection.off('call:log', updateLatestMessage);
      connection.off('message_hidden_for_user', onMessageHiddenForUser);
      connection.off('message_deleted_for_both', onMessageDeletedForBoth);
      connection.off('conversation_history_hidden', onConversationHistoryHidden);
      connection.off('conversation_history_cleared', onConversationHistoryCleared);
      connection.off('user_online', onUserOnline);
      connection.off('user_offline', onUserOffline);
      connection.disconnect();
      setSocket((current) => current === connection ? null : current);
      setConnected(false);
      seenIncomingIds.current.clear();
      readWithoutIncrementIds.current.clear();
      hiddenMessageIds.current.clear();
    };
  }, [conversation?._id, logout, markMessageRead, navigate, refreshConversation, updateLatestMessage, user._id]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('twotalk-theme', theme);
    const themeColor = THEMES.find((option) => option.id === theme)?.color;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', themeColor ?? '#101118');
  }, [theme]);

  const unreadCount = conversation?.unreadCount ?? 0;
  useEffect(() => {
    document.title = unreadCount ? `(${unreadCount}) TwoTalk` : 'TwoTalk — just us';
    return () => { document.title = 'TwoTalk — just us'; };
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
  const openSettings = useCallback(() => setSettingsOpen(true), []);
  const contextValue = useMemo(() => ({
    conversation,
    conversationLoading,
    conversationError,
    accountMessagingUnavailable,
    refreshConversation,
    updateLatestMessage,
    markConversationRead,
    socket,
    connected,
    activeConversationId,
    theme,
    setTheme,
    openSettings,
    callControls
  }), [
    conversation,
    conversationLoading,
    conversationError,
    accountMessagingUnavailable,
    refreshConversation,
    updateLatestMessage,
    markConversationRead,
    socket,
    connected,
    activeConversationId,
    theme,
    openSettings,
    callControls
  ]);

  async function handleLogout() {
    try {
      await logout();
    } catch (error) {
      toast.error(error.message);
    }
  }

  return (
    <AuthenticatedAppContext.Provider value={contextValue}>
      <Outlet context={contextValue} />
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
      {settingsOpen && <SettingsDialog
        user={user}
        onClose={() => setSettingsOpen(false)}
        onUserUpdated={setUser}
        theme={theme}
        onThemeChange={setTheme}
        onLogout={handleLogout}
      />}
    </AuthenticatedAppContext.Provider>
  );
}
