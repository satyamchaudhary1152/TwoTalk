import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft, BellOff, CheckSquare, Copy, Info, ImagePlus, Link2, LogOut,
  MoreHorizontal, Reply, Search, Send, Settings2, Smile, Trash2, UserPlus, UsersRound, X
} from 'lucide-react';
import toast from 'react-hot-toast';
import Avatar from '../components/Avatar';
import ConfirmDialog from '../components/ConfirmDialog';
import GroupManagementPanel from '../components/GroupManagementPanel';
import { useAuth } from '../context/AuthContext';
import { useAuthenticatedApp } from '../context/AuthenticatedAppContext';
import { api } from '../services/api';

const MAX_IMAGE_SIZE_MB = Number(import.meta.env.VITE_MAX_IMAGE_SIZE_MB) || 5;

function mergeMessages(current, incoming) {
  const next = new Map(current.map((message) => [message._id ?? message.clientMessageId, message]));
  for (const message of incoming) {
    const previous = [...next.entries()].find(([, item]) => (
      item.clientMessageId && item.clientMessageId === message.clientMessageId
    ));
    if (previous) next.delete(previous[0]);
    next.set(message._id ?? message.clientMessageId, message);
  }
  return [...next.values()].sort((first, second) => (
    new Date(first.createdAt) - new Date(second.createdAt)
  ));
}

function messageTime(value) {
  return new Date(value).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

export default function GroupChatPage() {
  const { groupId } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { socket, connected } = useAuthenticatedApp();
  const [group, setGroup] = useState(null);
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  const [replyTarget, setReplyTarget] = useState(null);
  const [editing, setEditing] = useState(null);
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [settingsSection, setSettingsSection] = useState(null);
  const [membersOpen, setMembersOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState([]);
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmDeleteSelected, setConfirmDeleteSelected] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [cursor, setCursor] = useState(null);
  const [typingUserIds, setTypingUserIds] = useState([]);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [hasNewMessages, setHasNewMessages] = useState(false);
  const [highlightedMessageId, setHighlightedMessageId] = useState(null);
  const [presenceById, setPresenceById] = useState({});
  const scrollRef = useRef(null);
  const fileRef = useRef(null);
  const typingTimer = useRef(null);
  const mountedRef = useRef(true);
  const groupRequestVersion = useRef(0);
  const sendingRef = useRef(false);
  const loadingOlderRef = useRef(false);
  const menuRef = useRef(null);
  const messageRefs = useRef(new Map());
  const typingTimersRef = useRef(new Map());

  const memberById = useMemo(
    () => new Map((group?.members ?? []).map((member) => [member._id, member])),
    [group?.members]
  );
  const typingLabel = useMemo(() => {
    const names = typingUserIds
      .filter((id) => id !== user._id)
      .map((id) => memberById.get(id)?.displayName)
      .filter(Boolean);
    if (!names.length) return '';
    if (names.length === 1) return `${names[0]} is typing…`;
    return `${names.slice(0, 2).join(' and ')} are typing…`;
  }, [memberById, typingUserIds, user._id]);
  const searchResults = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return [];
    return messages
      .filter((message) => message.text?.toLowerCase().includes(query))
      .slice(-6)
      .reverse();
  }, [messages, searchQuery]);

  const refreshGroup = useCallback(async () => {
    const { group: refreshed } = await api.get(`/groups/${groupId}`);
    setGroup(refreshed);
    return refreshed;
  }, [groupId]);

  const loadGroup = useCallback(async () => {
    const version = ++groupRequestVersion.current;
    setLoading(true);
    setError('');
    try {
      const [groupResult, messageResult] = await Promise.all([
        api.get(`/groups/${groupId}`),
        api.get(`/groups/${groupId}/messages?limit=40`)
      ]);
      if (version !== groupRequestVersion.current) return;
      setGroup(groupResult.group);
      setMessages(messageResult.messages ?? []);
      setHasMore(Boolean(messageResult.hasMore));
      setCursor(messageResult.nextCursor);
      void api.patch(`/groups/${groupId}/read`, {}).catch(() => {});
      requestAnimationFrame(() => {
        if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
      });
    } catch (loadError) {
      if (version === groupRequestVersion.current) setError(loadError.message);
    } finally {
      if (version === groupRequestVersion.current) setLoading(false);
    }
  }, [groupId]);

  useEffect(() => {
    mountedRef.current = true;
    setGroup(null);
    setMessages([]);
    setReplyTarget(null);
    setEditing(null);
    loadGroup();
    return () => {
      mountedRef.current = false;
      groupRequestVersion.current += 1;
    };
  }, [loadGroup]);

  useEffect(() => {
    setPresenceById(Object.fromEntries(
      (group?.members ?? []).map((member) => [member._id, {
        isOnline: member.isOnline,
        lastSeen: member.lastSeen
      }])
    ));
  }, [group?.members]);

  useEffect(() => {
    if (!menuOpen) return undefined;
    function handlePointerDown(event) {
      if (!menuRef.current?.contains(event.target)) setMenuOpen(false);
    }
    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuOpen]);

  const markRead = useCallback(async () => {
    try {
      await api.patch(`/groups/${groupId}/read`, {});
    } catch {
      // A later visible-message update will retry the read position.
    }
  }, [groupId]);

  useEffect(() => {
    if (!socket || !connected) return undefined;
    socket.timeout(10_000).emit('group_join', { groupId }, (timeoutError, result) => {
      if (timeoutError || result?.error) toast.error(result?.error ?? 'Unable to join this group.');
    });
    const onCreated = (message) => {
      if (String(message.groupId) !== groupId) return;
      const element = scrollRef.current;
      const nearBottom = !element || element.scrollHeight - element.scrollTop - element.clientHeight < 160;
      setMessages((current) => mergeMessages(current, [message]));
      if (nearBottom) {
        setHasNewMessages(false);
        markRead();
        requestAnimationFrame(() => {
          if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
        });
      } else {
        setHasNewMessages(true);
      }
    };
    const onUpdated = (message) => {
      if (String(message.groupId) === groupId) {
        setMessages((current) => mergeMessages(current, [message]));
      }
    };
    const onDeleted = (event) => {
      if (String(event.groupId) !== groupId) return;
      setMessages((current) => current.filter((message) => message._id !== event.messageId));
      setSelectedIds((current) => current.filter((id) => id !== event.messageId));
    };
    const onMembershipChanged = (event) => {
      if (String(event.groupId) === groupId) refreshGroup().catch((refreshError) => toast.error(refreshError.message));
    };
    const onAccessRevoked = (event) => {
      if (String(event.groupId) !== groupId) return;
      toast.error('You no longer have access to this group.');
      navigate('/groups', { replace: true });
    };
    const onTypingStart = (event) => {
      if (String(event.groupId) === groupId) {
        setTypingUserIds((current) => current.includes(event.userId) ? current : [...current, event.userId]);
        clearTimeout(typingTimersRef.current.get(event.userId));
        typingTimersRef.current.set(event.userId, setTimeout(() => {
          setTypingUserIds((current) => current.filter((id) => id !== event.userId));
          typingTimersRef.current.delete(event.userId);
        }, 3000));
      }
    };
    const onTypingStop = (event) => {
      if (String(event.groupId) === groupId) {
        clearTimeout(typingTimersRef.current.get(event.userId));
        typingTimersRef.current.delete(event.userId);
        setTypingUserIds((current) => current.filter((id) => id !== event.userId));
      }
    };
    const onPresenceSnapshot = (event) => {
      if (String(event.groupId) !== groupId) return;
      setPresenceById((current) => {
        const next = { ...current };
        for (const member of event.members ?? []) {
          next[member.userId] = {
            isOnline: member.isOnline,
            lastSeen: member.lastSeen
          };
        }
        return next;
      });
    };
    const onPresenceUpdated = (event) => {
      if (String(event.groupId) !== groupId) return;
      setPresenceById((current) => ({
        ...current,
        [event.userId]: { isOnline: event.isOnline, lastSeen: event.lastSeen ?? null }
      }));
    };
    socket.on('group_message_created', onCreated);
    socket.on('group_message_updated', onUpdated);
    socket.on('group_message_deleted', onDeleted);
    socket.on('group_member_joined', onMembershipChanged);
    socket.on('group_member_left', onMembershipChanged);
    socket.on('group_member_removed', onMembershipChanged);
    socket.on('group_member_role_updated', onMembershipChanged);
    socket.on('group_owner_transferred', onMembershipChanged);
    socket.on('group_settings_updated', onMembershipChanged);
    socket.on('group_access_revoked', onAccessRevoked);
    socket.on('group_typing_start', onTypingStart);
    socket.on('group_typing_stop', onTypingStop);
    socket.on('group_presence_snapshot', onPresenceSnapshot);
    socket.on('group_presence_updated', onPresenceUpdated);
    return () => {
      if (socket.connected) socket.emit('group_leave', { groupId });
      clearTimeout(typingTimer.current);
      if (socket.connected) socket.emit('group_typing_stop');
      socket.off('group_message_created', onCreated);
      socket.off('group_message_updated', onUpdated);
      socket.off('group_message_deleted', onDeleted);
      socket.off('group_member_joined', onMembershipChanged);
      socket.off('group_member_left', onMembershipChanged);
      socket.off('group_member_removed', onMembershipChanged);
      socket.off('group_member_role_updated', onMembershipChanged);
      socket.off('group_owner_transferred', onMembershipChanged);
      socket.off('group_settings_updated', onMembershipChanged);
      socket.off('group_access_revoked', onAccessRevoked);
      socket.off('group_typing_start', onTypingStart);
      socket.off('group_typing_stop', onTypingStop);
      socket.off('group_presence_snapshot', onPresenceSnapshot);
      socket.off('group_presence_updated', onPresenceUpdated);
      for (const timer of typingTimersRef.current.values()) clearTimeout(timer);
      typingTimersRef.current.clear();
    };
  }, [connected, groupId, markRead, navigate, refreshGroup, socket]);

  async function loadOlder() {
    if (!cursor || !hasMore || loadingOlderRef.current) return;
    loadingOlderRef.current = true;
    setLoadingOlder(true);
    const element = scrollRef.current;
    const previousHeight = element?.scrollHeight ?? 0;
    const previousTop = element?.scrollTop ?? 0;
    try {
      const page = await api.get(`/groups/${groupId}/messages?limit=40&before=${encodeURIComponent(cursor)}`);
      if (!mountedRef.current) return;
      setMessages((current) => mergeMessages(current, page.messages ?? []));
      setHasMore(Boolean(page.hasMore));
      setCursor(page.nextCursor);
      requestAnimationFrame(() => {
        if (element) element.scrollTop = previousTop + element.scrollHeight - previousHeight;
      });
    } catch (loadError) {
      toast.error(loadError.message);
    } finally {
      loadingOlderRef.current = false;
      if (mountedRef.current) setLoadingOlder(false);
    }
  }

  function updateText(value) {
    setText(value);
    if (value.trim() && socket?.connected) {
      socket.emit('group_typing_start');
      clearTimeout(typingTimer.current);
      typingTimer.current = setTimeout(() => socket.emit('group_typing_stop'), 1400);
    } else {
      clearTimeout(typingTimer.current);
      socket?.emit('group_typing_stop');
    }
  }

  function sendText(event) {
    event?.preventDefault();
    if (editing) {
      saveEdit();
      return;
    }
    const value = text.trim();
    if (!value || sendingRef.current) return;
    if (!socket?.connected || !connected) {
      toast.error('Reconnect before sending a group message.');
      return;
    }
    const clientMessageId = crypto.randomUUID();
    const optimistic = {
      clientMessageId,
      groupId,
      senderId: user._id,
      sender: user,
      type: 'text',
      text: value,
      replyTo: replyTarget ? {
        _id: replyTarget._id,
        senderId: replyTarget.senderId,
        sender: replyTarget.sender,
        type: replyTarget.type,
        text: replyTarget.text
      } : null,
      reactions: [],
      createdAt: new Date().toISOString(),
      pending: true
    };
    setMessages((current) => mergeMessages(current, [optimistic]));
    setText('');
    setReplyTarget(null);
    socket.emit('group_typing_stop');
    clearTimeout(typingTimer.current);
    sendingRef.current = true;
    setSending(true);
    socket.timeout(10_000).emit('group_send_message', {
      groupId,
      text: value,
      ...(optimistic.replyTo?._id ? { replyTo: optimistic.replyTo._id } : {}),
      clientMessageId
    }, (timeoutError, result) => {
      if (!mountedRef.current) return;
      if (timeoutError || result?.error) {
        setMessages((current) => current.map((message) => (
          message.clientMessageId === clientMessageId
            ? { ...message, pending: false, failed: true }
            : message
        )));
        toast.error(result?.error ?? 'Message confirmation timed out.');
      } else if (result?.message) {
        setMessages((current) => mergeMessages(current, [result.message]));
      }
      sendingRef.current = false;
      setSending(false);
    });
    requestAnimationFrame(() => {
      if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    });
  }

  function retryMessage(message) {
    if (!socket?.connected || !connected || sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);
    setMessages((current) => current.map((item) => (
      item.clientMessageId === message.clientMessageId
        ? { ...item, pending: true, failed: false }
        : item
    )));
    socket.timeout(10_000).emit('group_send_message', {
      groupId,
      text: message.text,
      ...(message.replyTo?._id ? { replyTo: message.replyTo._id } : {}),
      clientMessageId: message.clientMessageId
    }, (timeoutError, result) => {
      if (!mountedRef.current) return;
      if (timeoutError || result?.error) {
        setMessages((current) => current.map((item) => (
          item.clientMessageId === message.clientMessageId
            ? { ...item, pending: false, failed: true }
            : item
        )));
        toast.error(result?.error ?? 'Message confirmation timed out.');
      } else if (result?.message) {
        setMessages((current) => mergeMessages(current, [result.message]));
      }
      sendingRef.current = false;
      setSending(false);
    });
  }

  async function sendImage(file) {
    if (!file) return;
    const allowed = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
    if (!allowed.includes(file.type)) {
      toast.error('Choose a JPG, PNG, WebP, or GIF image.');
      return;
    }
    if (file.size > MAX_IMAGE_SIZE_MB * 1024 * 1024) {
      toast.error(`Images must be no larger than ${MAX_IMAGE_SIZE_MB} MB.`);
      return;
    }
    setUploading(true);
    try {
      const { image } = await api.upload('/uploads/image', file);
      const { message } = await api.post(`/groups/${groupId}/messages`, {
        type: 'image',
        imageUrl: image.url,
        imagePublicId: image.publicId,
        clientMessageId: crypto.randomUUID(),
        ...(replyTarget?._id ? { replyTo: replyTarget._id } : {})
      });
      setMessages((current) => mergeMessages(current, [message]));
      setReplyTarget(null);
    } catch (uploadError) {
      toast.error(uploadError.message);
    } finally {
      setUploading(false);
    }
  }

  async function react(message, emoji) {
    try {
      const { message: updated } = await api.post(
        `/groups/${groupId}/messages/${message._id}/reactions`,
        { emoji }
      );
      setMessages((current) => mergeMessages(current, [updated]));
    } catch (reactionError) {
      toast.error(reactionError.message);
    }
  }

  async function saveEdit() {
    if (!editing || !text.trim()) return;
    try {
      const { message } = await api.patch(`/groups/${groupId}/messages/${editing._id}`, { text: text.trim() });
      setMessages((current) => mergeMessages(current, [message]));
      setEditing(null);
      setText('');
    } catch (editError) {
      toast.error(editError.message);
    }
  }

  async function deleteMessage(message) {
    try {
      await api.delete(`/groups/${groupId}/messages/${message._id}`);
      setMessages((current) => current.filter((item) => item._id !== message._id));
      setSelectedIds((current) => current.filter((id) => id !== message._id));
    } catch (deleteError) {
      toast.error(deleteError.message);
    }
  }

  if (loading) {
    return <div className="group-chat-state" role="status"><span className="spinner small" />Loading group…</div>;
  }
  if (error || !group) {
    return (
      <div className="group-chat-state group-chat-state-error" role="alert">
        <p>{error || 'Group not found.'}</p>
        <button type="button" className="settings-secondary-button" onClick={() => navigate('/groups')}>Back to Groups</button>
      </div>
    );
  }

  const ownMember = memberById.get(user._id);
  const canModerate = ownMember?.role === 'owner' || ownMember?.role === 'admin';
  const visibleMessages = searchQuery.trim()
    ? messages.filter((message) => message.text?.toLowerCase().includes(searchQuery.trim().toLowerCase()))
    : messages;

  function toggleSelected(messageId) {
    setSelectedIds((current) => current.includes(messageId)
      ? current.filter((id) => id !== messageId)
      : [...current, messageId]);
  }

  async function copySelected() {
    const textToCopy = messages
      .filter((message) => selectedIds.includes(message._id))
      .map((message) => message.text)
      .filter(Boolean)
      .join('\n');
    try {
      await navigator.clipboard.writeText(textToCopy);
      toast.success('Selected messages copied');
    } catch {
      toast.error('Copy is unavailable.');
    }
  }

  async function deleteSelected() {
    const selected = messages.filter((message) => selectedIds.includes(message._id));
    try {
      await Promise.all(selected.map((message) => api.delete(`/groups/${groupId}/messages/${message._id}`)));
      setMessages((current) => current.filter((item) => !selectedIds.includes(item._id)));
      setSelectionMode(false);
      setSelectedIds([]);
      setConfirmDeleteSelected(false);
      toast.success('Selected messages deleted');
    } catch (deleteError) {
      toast.error(deleteError.message);
    }

    function scrollToSearchResult(message) {
      setHighlightedMessageId(message._id);
      setSearchQuery('');
      setSearchOpen(false);
      requestAnimationFrame(() => {
        messageRefs.current.get(message._id)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      });
    }
  }

  async function muteGroup() {
    try {
      await api.patch(`/groups/${groupId}/me`, {
        notificationLevel: ownMember?.notificationLevel === 'muted' ? 'all' : 'muted'
      });
      await refreshGroup();
      toast.success(ownMember?.notificationLevel === 'muted' ? 'Group notifications unmuted' : 'Group notifications muted');
    } catch (muteError) {
      toast.error(muteError.message);
    }
    setMenuOpen(false);
  }

  async function leaveGroup() {
    try {
      await api.post(`/groups/${groupId}/leave`, {});
      navigate('/groups', { replace: true });
    } catch (leaveError) {
      toast.error(leaveError.message);
    }
    setMenuOpen(false);
  }

  function openSettings(section = 'info') {
    setSettingsSection(section);
    setMenuOpen(false);
  }

  async function clearChat() {
    try {
      await api.delete(`/groups/${groupId}/messages`);
      setMessages([]);
      setConfirmClear(false);
      toast.success('Chat cleared for you');
    } catch (clearError) {
      toast.error(clearError.message);
    }
    setMenuOpen(false);
  }

  return (
    <>
      <div className="group-chat-workspace">
        <aside className={`group-members-panel${membersOpen ? ' is-open' : ''}`} aria-label="Group members">
          <header>
            <div>
              <span className="settings-kicker">MEMBERS</span>
              <h2>{group.memberCount} people</h2>
            </div>
            <button type="button" className="groups-icon-button group-members-close" aria-label="Close members" onClick={() => setMembersOpen(false)}>
              <X size={18} />
            </button>
          </header>
          <div className="group-members-list">
            {group.members.map((member) => {
              const isTyping = typingUserIds.includes(member._id);
              const isOnline = presenceById[member._id]?.isOnline ?? member.isOnline;
              return (
                <article key={member._id}>
                  <div className="group-member-avatar">
                    <Avatar user={member} size="md" />
                    <span className={`group-member-presence${isOnline ? ' is-online' : ''}`} aria-label={isOnline ? 'Online' : 'Offline'} />
                  </div>
                  <div>
                    <strong>{member.displayName}</strong>
                    <span>{isTyping ? 'typing…' : member.role === 'owner' ? 'Owner' : member.role === 'admin' ? 'Admin' : isOnline ? 'Online' : 'Offline'}</span>
                  </div>
                </article>
              );
            })}
          </div>
        </aside>
        {membersOpen && <button type="button" className="group-members-backdrop" aria-label="Close members" onClick={() => setMembersOpen(false)} />}
        <section className="group-chat-page" aria-label={`${group.name} group chat`}>
        <header className="group-chat-header">
          <button type="button" className="group-chat-back" aria-label="Back to groups" onClick={() => navigate('/groups')}>
            <ArrowLeft size={19} aria-hidden="true" />
          </button>
          <Avatar user={{ displayName: group.name, profilePicture: group.avatarUrl }} size="md" />
          <div className="group-chat-heading">
            <strong>{group.name}</strong>
            <span>{group.memberCount} members · {group.visibility === 'invite' ? 'Invite-only' : 'Private'}</span>
          </div>
          <button type="button" className="groups-icon-button group-members-toggle" aria-label="View group members" onClick={() => setMembersOpen(true)}>
            <UsersRound size={20} aria-hidden="true" />
          </button>
          <button type="button" className="groups-icon-button" aria-label="Open group settings" onClick={() => openSettings('info')}>
            <Settings2 size={20} aria-hidden="true" />
          </button>
          <div ref={menuRef} className="group-chat-menu-wrap">
            <button type="button" className="groups-icon-button" aria-label="Group actions" aria-expanded={menuOpen} onClick={() => setMenuOpen((open) => !open)}>
              <MoreHorizontal size={20} aria-hidden="true" />
            </button>
            {menuOpen && (
              <div className="group-chat-menu" role="menu">
                <button type="button" role="menuitem" onClick={() => openSettings('info')}>
                  <Info size={16} aria-hidden="true" />Group info
                </button>
                <button type="button" role="menuitem" onClick={() => openSettings('add')}>
                  <UserPlus size={16} aria-hidden="true" />Add members
                </button>
                <button type="button" role="menuitem" onClick={() => openSettings('invitations')}>
                  <Link2 size={16} aria-hidden="true" />Invite via link
                </button>
                <button type="button" role="menuitem" onClick={() => openSettings('members')}>
                  <UsersRound size={16} aria-hidden="true" />Manage members
                </button>
                <button type="button" role="menuitem" onClick={() => { setSelectionMode(true); setSelectedIds([]); setMenuOpen(false); }}>
                  <CheckSquare size={16} aria-hidden="true" />Select messages
                </button>
                <button type="button" role="menuitem" onClick={() => { setSearchOpen((open) => !open); setMenuOpen(false); }}>
                  <Search size={16} aria-hidden="true" />Search within group
                </button>
                <button type="button" role="menuitem" onClick={muteGroup}>
                  <BellOff size={16} aria-hidden="true" />{ownMember?.notificationLevel === 'muted' ? 'Unmute notifications' : 'Mute notifications'}
                </button>
                <button type="button" role="menuitem" onClick={() => openSettings('permissions')}>
                  <Settings2 size={16} aria-hidden="true" />Group settings
                </button>
                {!ownMember || ownMember.role !== 'owner' ? (
                  <button type="button" role="menuitem" className="is-danger" onClick={leaveGroup}>
                    <LogOut size={16} aria-hidden="true" />Leave group
                  </button>
                ) : (
                  <button type="button" role="menuitem" className="is-danger" onClick={() => openSettings('permissions')}>
                    <Settings2 size={16} aria-hidden="true" />Delete group
                  </button>
                )}
                <button type="button" role="menuitem" onClick={() => { setConfirmClear(true); setMenuOpen(false); }}>
                  <Trash2 size={16} aria-hidden="true" />Clear chat
                </button>
              </div>
            )}
          </div>
        </header>

        {searchOpen && (
          <div className="group-chat-search-wrap">
            <div className="group-chat-search">
              <Search size={17} aria-hidden="true" />
              <input value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} placeholder="Search messages" autoFocus />
              <button type="button" aria-label="Close search" onClick={() => { setSearchOpen(false); setSearchQuery(''); }}>
                <X size={17} aria-hidden="true" />
              </button>
            </div>
            {searchQuery.trim() && (
              <div className="group-chat-search-results">
                {searchResults.length
                  ? searchResults.map((message) => (
                    <button type="button" key={message._id} onClick={() => scrollToSearchResult(message)}>
                      <strong>{message.sender?.displayName ?? 'Group member'}</strong>
                      <span>{message.text}</span>
                    </button>
                  ))
                  : <p>No messages found.</p>}
              </div>
            )}
          </div>
        )}

        {selectionMode && (
          <div className="group-selection-toolbar">
            <strong>{selectedIds.length} selected</strong>
            <button type="button" onClick={copySelected} disabled={!selectedIds.length}><Copy size={16} />Copy</button>
            <button type="button" onClick={() => setConfirmDeleteSelected(true)} disabled={!selectedIds.length}>Delete</button>
            <button type="button" onClick={() => { setSelectionMode(false); setSelectedIds([]); }}>Cancel</button>
          </div>
        )}

        <div
          className="group-chat-scroll"
          ref={scrollRef}
          onScroll={() => {
            const element = scrollRef.current;
            if (element && element.scrollHeight - element.scrollTop - element.clientHeight < 160) {
              setHasNewMessages(false);
              markRead();
            }
          }}
        >
          {hasMore && (
            <button type="button" className="group-load-older" onClick={loadOlder} disabled={loadingOlder}>
              {loadingOlder ? 'Loading earlier messages…' : 'Load earlier messages'}
            </button>
          )}
          {hasNewMessages && (
            <button type="button" className="group-new-message-indicator" onClick={() => {
              setHasNewMessages(false);
              if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
              markRead();
            }}>
              New messages ↓
            </button>
          )}
          {messages.length === 0 ? (
            <div className="group-chat-empty">
              <span className="directory-empty-icon"><UsersRound size={22} aria-hidden="true" /></span>
              <h2>Start your group conversation</h2>
              <p>Share a question, a useful resource, or what you’re studying today.</p>
            </div>
          ) : visibleMessages.map((message) => {
            const ownMessage = message.senderId === user._id;
            const isDeleted = Boolean(message.deletedAt);
            return (
              <article
                ref={(element) => {
                  if (message._id && element) messageRefs.current.set(message._id, element);
                }}
                className={`group-message ${ownMessage ? 'is-own' : ''}${highlightedMessageId === message._id ? ' is-highlighted' : ''}`}
                key={message._id ?? message.clientMessageId}
              >
                {selectionMode && message._id && (
                  <input
                    type="checkbox"
                    className="group-message-select"
                    checked={selectedIds.includes(message._id)}
                    onChange={() => toggleSelected(message._id)}
                    aria-label={`Select message from ${message.sender?.displayName ?? 'group member'}`}
                  />
                )}
                {!ownMessage && <Avatar user={message.sender ?? memberById.get(message.senderId)} size="sm" />}
                <div className="group-message-content">
                  {!ownMessage && <strong className="group-message-sender">{message.sender?.displayName ?? 'Group member'}</strong>}
                  <div className={`group-message-bubble${isDeleted ? ' is-deleted' : ''}`}>
                    {message.replyTo && (
                      <div className="group-reply-quote">
                        <strong>{message.replyTo.sender?.displayName ?? 'Reply'}</strong>
                        <span>{message.replyTo.deleted ? 'Message deleted' : message.replyTo.text || 'Photo'}</span>
                      </div>
                    )}
                    {isDeleted ? <p>This message was deleted</p> : (
                      <>
                        {message.type === 'image' && message.imageUrl && <img className="group-message-image" src={message.imageUrl} alt="Shared in the group" loading="lazy" />}
                        {message.text && <p>{message.text}</p>}
                      </>
                    )}
                    <footer>
                      <time dateTime={message.createdAt}>{messageTime(message.createdAt)}</time>
                      {message.isEdited && <span>Edited</span>}
                      {message.pending && <span>Sending…</span>}
                      {message.failed && <span>Not sent</span>}
                    </footer>
                  </div>
                  {!isDeleted && message._id && (
                    <div className="group-message-actions">
                      <button type="button" onClick={() => { setEditing(null); setReplyTarget(message); }}>
                        <Reply size={14} aria-hidden="true" />Reply
                      </button>
                      <button type="button" aria-label="React with a heart" onClick={() => react(message, '❤️')}>
                        <Smile size={14} aria-hidden="true" />React
                      </button>
                      {ownMessage && message.type === 'text' && (
                        <button type="button" onClick={() => { setReplyTarget(null); setEditing(message); setText(message.text); }}>Edit</button>
                      )}
                      {(ownMessage || canModerate) && message._id && (
                        <button type="button" onClick={() => deleteMessage(message)}>Delete</button>
                      )}
                    </div>
                  )}
                  {message.failed && (
                    <div className="group-message-actions">
                      <button type="button" onClick={() => retryMessage(message)}>Retry</button>
                    </div>
                  )}
                  {message.reactions?.length > 0 && (
                    <div className="group-message-reactions" aria-label="Message reactions">
                      {message.reactions.map((reaction, index) => (
                        <button
                          key={`${reaction.userId}-${reaction.emoji}-${index}`}
                          type="button"
                          onClick={() => react(message, reaction.emoji)}
                          aria-label={`React with ${reaction.emoji}`}
                        >
                          {reaction.emoji}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>

        <div className="group-composer-wrap">
          <div className="group-typing-indicator" aria-live="polite">{typingLabel}</div>
          {replyTarget && (
            <div className="group-composer-context">
              <span><strong>Replying to {replyTarget.sender?.displayName ?? 'message'}</strong><small>{replyTarget.text || 'Photo'}</small></span>
              <button type="button" className="groups-icon-button" aria-label="Cancel reply" onClick={() => setReplyTarget(null)}>
                <X size={16} aria-hidden="true" />
              </button>
            </div>
          )}
          {editing && (
            <div className="group-composer-context">
              <span><strong>Edit message</strong><small>Update your message in this group.</small></span>
              <button type="button" className="groups-icon-button" aria-label="Cancel edit" onClick={() => { setEditing(null); setText(''); }}>
                <X size={16} aria-hidden="true" />
              </button>
            </div>
          )}
          <form className="group-composer" onSubmit={sendText}>
            <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif" hidden onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              sendImage(file);
            }} />
            <button type="button" className="groups-icon-button" aria-label="Attach image" onClick={() => fileRef.current?.click()} disabled={uploading}>
              <ImagePlus size={19} aria-hidden="true" />
            </button>
            <textarea
              value={text}
              onChange={(event) => updateText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  sendText(event);
                }
              }}
              maxLength={5000}
              rows={1}
              aria-label="Message this group"
              placeholder={uploading ? 'Uploading image…' : connected ? 'Write a message…' : 'Reconnect to send a message'}
              disabled={!connected || uploading}
            />
            <button type="submit" className="group-send-button" aria-label={editing ? 'Save message' : 'Send message'} disabled={!text.trim() || sending || !connected}>
              <Send size={18} aria-hidden="true" />
            </button>
          </form>
          <p className="group-composer-note">Group messages are shared with all current members.</p>
        </div>
        </section>
      </div>

      {settingsSection && (
        <GroupManagementPanel
          group={group}
          currentUserId={user._id}
          initialSection={settingsSection}
          onClose={() => setSettingsSection(null)}
          onRefresh={refreshGroup}
          onSearch={() => {
            setSettingsSection(null);
            setSearchOpen(true);
          }}
          onClear={() => setMessages([])}
          onDeleted={() => {
            setSettingsSection(null);
            navigate('/groups', { replace: true });
          }}
        />
      )}
      {confirmClear && (
        <ConfirmDialog
          title="Clear chat for you?"
          message="This hides messages from your view only. Other members keep their history."
          confirmLabel="Clear chat"
          busyLabel="Clearing…"
          onConfirm={clearChat}
          onCancel={() => setConfirmClear(false)}
        />
      )}
      {confirmDeleteSelected && (
        <ConfirmDialog
          title={`Delete ${selectedIds.length} selected message${selectedIds.length === 1 ? '' : 's'}?`}
          message="These messages will be removed for every current group member."
          confirmLabel="Delete messages"
          busyLabel="Deleting…"
          onConfirm={deleteSelected}
          onCancel={() => setConfirmDeleteSelected(false)}
        />
      )}
    </>
  );
}
