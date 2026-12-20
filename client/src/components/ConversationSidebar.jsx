import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Bell, MessageCircleHeart, MoreHorizontal, Pin, Plus, RefreshCw, Search, Sparkles, Trash2, UsersRound } from 'lucide-react';
import toast from 'react-hot-toast';
import Avatar from '../components/Avatar';
import ConfirmDialog from '../components/ConfirmDialog';
import ContextMenu, { getMenuPosition } from '../components/ContextMenu';
import NewChatDialog from '../components/NewChatDialog';
import ProfilePhotoViewer from '../components/ProfilePhotoViewer';
import { useAuth } from '../context/AuthContext';
import { useAuthenticatedApp } from '../context/AuthenticatedAppContext';
import { api } from '../services/api';
import {
  readPinnedConversationIds,
  removeUnavailablePinnedConversations,
  togglePinnedConversation,
  writePinnedConversationIds
} from '../utils/pinnedConversations';

function formatConversationTime(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  if (date.toDateString() === now.toDateString()) {
    return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function lastMessagePreview(message, currentUserId) {
  if (!message) return 'Start your private conversation';
  let preview;
  if (message.type === 'image') preview = message.text ? `Photo: ${message.text}` : 'Photo';
  else if (message.type === 'call') {
    if (message.callStatus === 'missed') preview = `Missed ${message.callType ?? 'audio'} call`;
    else if (message.callStatus === 'declined') preview = 'Call declined';
    else if (message.callStatus === 'busy') preview = 'Busy';
    else if (message.callStatus === 'unavailable') preview = 'Call attempt';
    else preview = `${message.callType === 'video' ? 'Video' : 'Audio'} call`;
  } else preview = message.text;
  return message.senderId === currentUserId ? `You: ${preview}` : preview;
}

function partnerPresence(partner) {
  if (partner.isOnline === null && partner.lastSeen === null) return 'Presence unavailable';
  if (partner.isOnline) return 'Online now';
  if (!partner.lastSeen) return 'Offline';
  const date = new Date(partner.lastSeen);
  if (Number.isNaN(date.getTime())) return 'Offline';
  return `Last seen ${date.toLocaleDateString([], { month: 'short', day: 'numeric' })}`;
}

const FEATURED_CONTENT = {
  eyebrow: 'A LITTLE REMINDER',
  title: 'Good conversations start with hello.',
  description: 'Your people are just a message away.'
};

export default function ConversationSidebar() {
  const { user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const activeConversationId = location.pathname.match(/^\/chat\/([^/]+)\/?$/)?.[1] ?? null;
  const {
    conversations,
    conversationLoading,
    conversationError,
    refreshConversation,
    startConversation,
    openSettings
  } = useAuthenticatedApp();
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [photoUser, setPhotoUser] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [actionMenu, setActionMenu] = useState(null);
  const [confirmation, setConfirmation] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [pinnedIds, setPinnedIds] = useState(() => new Set());
  const pinStorageKey = `twotalk-pinned-conversations:${user._id}`;
  const pinStorageReady = useRef(false);
  const longPressTimer = useRef(null);
  const longPressTriggered = useRef(false);
  const touchOrigin = useRef(null);
  const closeMenu = useCallback(() => setActionMenu(null), []);

  useEffect(() => {
    pinStorageReady.current = false;
    try {
      setPinnedIds(readPinnedConversationIds(pinStorageKey));
    } catch {
      setPinnedIds(new Set());
      toast.error('Pinned conversations could not be loaded from this device.');
    }
    pinStorageReady.current = true;
  }, [pinStorageKey]);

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

  useEffect(() => {
    if (!pinStorageReady.current || conversationLoading || conversationError) return;
    const next = removeUnavailablePinnedConversations(pinnedIds, conversations);
    if (next.size === pinnedIds.size) return;
    try {
      writePinnedConversationIds(pinStorageKey, next);
      setPinnedIds(next);
    } catch {
      toast.error('Unavailable conversation pins could not be removed from this device.');
    }
  }, [conversations, conversationError, conversationLoading, pinStorageKey, pinnedIds]);

  function togglePinned(conversationId) {
    if (!conversationId || !pinStorageReady.current) return;
    const id = String(conversationId);
    const next = togglePinnedConversation(pinnedIds, id);
    try {
      writePinnedConversationIds(pinStorageKey, next);
      setPinnedIds(next);
    } catch {
      toast.error('This conversation could not be pinned on this device.');
    }
  }

  async function retryLoading() {
    setRefreshing(true);
    try {
      await refreshConversation();
    } catch (error) {
      toast.error(error.message);
    } finally {
      setRefreshing(false);
    }
  }

  function showActions(conversation, position) {
    if (!conversation?._id) return;
    setActionMenu({ conversationId: String(conversation._id), position });
  }

  function onConversationContextMenu(conversation, event) {
    event.preventDefault();
    showActions(conversation, getMenuPosition(event.clientX, event.clientY, actionItems.length));
  }

  function onConversationTouchStart(conversation, event) {
    const touch = event.touches[0];
    if (!touch) return;
    touchOrigin.current = { x: touch.clientX, y: touch.clientY };
    longPressTimer.current = setTimeout(() => {
      longPressTriggered.current = true;
      showActions(conversation, getMenuPosition(touch.clientX, touch.clientY, actionItems.length));
      window.navigator.vibrate?.(18);
    }, 550);
  }

  function cancelLongPress() {
    clearTimeout(longPressTimer.current);
    longPressTimer.current = null;
    touchOrigin.current = null;
  }

  function onConversationTouchMove(event) {
    const touch = event.touches[0];
    if (!touch || !touchOrigin.current) return cancelLongPress();
    if (Math.abs(touch.clientX - touchOrigin.current.x) > 10
      || Math.abs(touch.clientY - touchOrigin.current.y) > 10) cancelLongPress();
  }

  function onConversationClick(event) {
    if (!longPressTriggered.current) return;
    event.preventDefault();
    event.stopPropagation();
    longPressTriggered.current = false;
  }

  function openConfirmation(scope) {
    setConfirmation({ scope, conversationId: actionMenu?.conversationId });
  }

  async function deleteConversation() {
    if (!confirmation) return;
    setDeleting(true);
    try {
      if (confirmation.scope === 'all') {
        await api.delete('/conversations');
      } else {
        await api.delete(`/conversations/${confirmation.conversationId}`, { scope: confirmation.scope });
      }
      setConfirmation(null);
      toast.success(confirmation.scope === 'both'
        ? 'Conversation deleted for both of you'
        : 'Conversation deleted for you');
      refreshConversation().catch((error) => toast.error(`Deleted, but the conversation list could not refresh: ${error.message}`));
      setActionMenu(null);
    } catch (error) {
      toast.error(error.message);
    } finally {
      setDeleting(false);
    }
  }

  const actionItems = [
    {
      label: pinnedIds.has(String(actionMenu?.conversationId)) ? 'Unpin on this device' : 'Pin on this device',
      onSelect: () => {
        togglePinned(actionMenu?.conversationId);
        setActionMenu(null);
      }
    },
    { label: 'Delete for me', danger: true, onSelect: () => openConfirmation('me') },
    { label: 'Delete for both', danger: true, onSelect: () => openConfirmation('both') }
  ];
  const confirmationCopy = confirmation?.scope === 'both'
    ? {
      title: 'Delete for both?',
      message: 'This will delete the conversation history for both participants. This action cannot be undone.',
      confirmLabel: 'Delete for both'
    }
    : confirmation?.scope === 'all'
      ? {
        title: 'Delete all conversations?',
        message: "This will clear all your existing conversations. The other person's history will remain unchanged.",
        confirmLabel: 'Delete all for me'
      }
      : confirmation
        ? {
          title: 'Delete conversation for you?',
          message: 'Are you sure you want to delete this conversation from your account? The other person will still have their messages.',
          confirmLabel: 'Delete for me'
        }
        : null;
  const visibleConversations = conversations.filter((conversation) => !conversation.historyHidden);
  const filteredConversations = visibleConversations.filter((conversation) => {
    const query = search.trim().toLocaleLowerCase();
    const matchesSearch = !query || [
      conversation.otherUser.displayName,
      conversation.otherUser.username,
      conversation.lastMessage?.text
    ].some((value) => value?.toLocaleLowerCase().includes(query));
    return matchesSearch && (filter !== 'unread' || conversation.unreadCount > 0);
  });
  const pinnedConversations = filteredConversations.filter((conversation) => pinnedIds.has(String(conversation._id)));
  const otherConversations = filteredConversations.filter((conversation) => !pinnedIds.has(String(conversation._id)));
  const renderConversationCard = (conversation) => {
    const conversationId = String(conversation._id);
    const isActive = conversationId === activeConversationId;
    const isPinned = pinnedIds.has(conversationId);
    return (
      <article
        key={conversation._id}
        className={`conversation-card ${isActive ? 'conversation-card-active' : ''} ${isPinned ? 'conversation-card-pinned' : ''}`}
        onContextMenu={(event) => onConversationContextMenu(conversation, event)}
        onTouchStart={(event) => onConversationTouchStart(conversation, event)}
        onTouchMove={onConversationTouchMove}
        onTouchEnd={cancelLongPress}
        onTouchCancel={cancelLongPress}
        onClick={onConversationClick}
      >
        <button
          type="button"
          className="conversation-card-photo profile-avatar-button"
          aria-label={`View ${conversation.otherUser.displayName}'s profile photo`}
          onClick={() => setPhotoUser(conversation.otherUser)}
        >
          <div className="conversation-card-avatar">
            <Avatar user={conversation.otherUser} size="xl" />
            <span className={`presence-dot ${conversation.otherUser.isOnline ? 'online' : ''}`} />
          </div>
        </button>
        <Link
          to={`/chat/${conversation._id}`}
          className="conversation-card-link"
          aria-current={isActive ? 'page' : undefined}
          aria-label={`Open private chat with ${conversation.otherUser.displayName}`}
        >
          <div className="conversation-card-copy">
            <div className="conversation-card-name-row">
              <strong>{conversation.otherUser.displayName}</strong>
              <span className={`conversation-presence ${conversation.otherUser.isOnline ? 'online-label' : ''}`}>
                {partnerPresence(conversation.otherUser)}
              </span>
            </div>
            <p>{lastMessagePreview(conversation.lastMessage, user._id)}</p>
          </div>
          <div className="conversation-card-meta">
            <time dateTime={conversation.lastMessageAt ?? undefined}>
              {formatConversationTime(conversation.lastMessageAt)}
            </time>
            {isPinned && <span className="conversation-pin-indicator" aria-label="Pinned on this device"><Pin size={13} /></span>}
            {conversation.unreadCount > 0 && (
              <span className="conversation-unread-badge" aria-label={`${conversation.unreadCount} unread messages`}>
                {conversation.unreadCount > 99 ? '99+' : conversation.unreadCount}
              </span>
            )}
          </div>
        </Link>
        <button
          type="button"
          className="conversation-actions-button"
          aria-label={`Actions for conversation with ${conversation.otherUser.displayName}`}
          aria-haspopup="menu"
          onClick={(event) => {
            event.stopPropagation();
            const rect = event.currentTarget.getBoundingClientRect();
            showActions(conversation, getMenuPosition(rect.right, rect.bottom, actionItems.length));
          }}
        >
          <MoreHorizontal size={19} />
        </button>
      </article>
    );
  };

  return (
    <aside className="conversation-sidebar" id="conversation-list-panel" aria-label="Conversations">
      <div className="app-frame conversation-list-frame">
        <header className="conversation-list-header">
          <div className="header-brand">
            <span className="brand-mark"><MessageCircleHeart size={17} /></span>
            <span>twotalk<span className="brand-dot">.</span></span>
          </div>
          <div className="conversation-list-profile">
            <button type="button" className="conversation-profile-button" aria-label="Open profile settings" onClick={() => navigate('/settings/account')}>
              <Avatar user={user} size="md" />
            </button>
            <div className="conversation-profile-copy">
              <strong>{user.displayName}</strong>
              <span>Your space</span>
            </div>
            <button type="button" className="icon-button conversation-notifications-button" aria-label="Open notification settings" onClick={() => navigate('/settings/notifications')}>
              <Bell size={19} />
            </button>
            <button type="button" className="icon-button conversation-settings-button" aria-label="Open settings" onClick={openSettings}>
              <MoreHorizontal size={22} />
            </button>
          </div>
        </header>

        <section className="conversation-list-content" aria-labelledby="conversation-list-title">
          <div className="conversation-list-title-row">
            <div className="conversation-list-title-copy">
              <span className="eyebrow">YOUR SPACE</span>
              <h1 id="conversation-list-title">Conversations</h1>
            </div>
            <div className="conversation-list-action-buttons">
              <button type="button" className="new-group-button" onClick={() => toast('Group creation is coming soon.')}>
                <UsersRound size={17} /><span>New Group</span>
              </button>
              <button type="button" className="new-chat-button" onClick={() => setNewChatOpen(true)}>
                <Plus size={16} /><span>New chat</span>
              </button>
              <button
                type="button"
                className="delete-all-button"
                aria-label="Clear all conversations for me"
                title="Clear all for me"
                onClick={() => openConfirmation('all')}
                disabled={!conversations.length || conversationLoading}
              >
                <Trash2 size={16} /><span>Clear all</span>
              </button>
            </div>
          </div>

          <label className="conversation-search">
            <Search size={17} aria-hidden="true" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search conversations"
              aria-label="Search conversations"
            />
          </label>

          <div className="conversation-filter-list" role="group" aria-label="Filter conversations">
            {[
              ['all', 'All'],
              ['unread', 'Unread'],
              ['personal', 'Personal'],
              ['groups', 'Groups']
            ].map(([value, label]) => (
              <button
                type="button"
                key={value}
                className={`conversation-filter${filter === value ? ' is-active' : ''}`}
                aria-pressed={filter === value}
                onClick={() => setFilter(value)}
              >
                {label}
                {value === 'unread' && visibleConversations.some((conversation) => conversation.unreadCount > 0) && (
                  <span>{visibleConversations.filter((conversation) => conversation.unreadCount > 0).length}</span>
                )}
              </button>
            ))}
          </div>

          <article className="conversation-featured-card">
            <span className="conversation-featured-icon"><Sparkles size={19} /></span>
            <div>
              <span className="conversation-featured-eyebrow">{FEATURED_CONTENT.eyebrow}</span>
              <h2>{FEATURED_CONTENT.title}</h2>
              <p>{FEATURED_CONTENT.description}</p>
            </div>
          </article>

          {conversationLoading && !conversations.length ? (
            <div className="conversation-list-state" role="status">
              <span className="spinner" />Loading your conversations…
            </div>
          ) : conversationError && !conversations.length ? (
            <div className="conversation-list-state conversation-list-error" role="alert">
              <p>{conversationError}</p>
              <button type="button" className="button conversation-retry" onClick={retryLoading} disabled={refreshing}>
                <RefreshCw size={15} />{refreshing ? 'Trying again…' : 'Try again'}
              </button>
            </div>
          ) : (
            <>
              {filter !== 'groups' && (
                <section className="conversation-home-section" aria-labelledby="your-groups-title">
                  <div className="conversation-home-section-heading">
                    <h2 id="your-groups-title">Your Groups</h2>
                  </div>
                  <div className="conversation-groups-empty">
                    <span className="conversation-groups-icon"><UsersRound size={19} /></span>
                    <div>
                      <strong>Your group chats will live here</strong>
                      <p>Group conversations are coming soon.</p>
                    </div>
                  </div>
                </section>
              )}

              {filter !== 'groups' && <section className="conversation-home-section" aria-labelledby="recent-chats-title">
                <div className="conversation-home-section-heading">
                  <h2 id="recent-chats-title">Your Recent Chats</h2>
                  <span>{filteredConversations.length}</span>
                </div>
                {filteredConversations.length ? (
                  <div className="conversation-card-groups">
                    {pinnedConversations.length > 0 && (
                      <section className="conversation-card-group" aria-labelledby="pinned-conversations-title">
                        <h3 id="pinned-conversations-title"><Pin size={14} />Pinned on this device</h3>
                        <div className="conversation-card-list">{pinnedConversations.map(renderConversationCard)}</div>
                      </section>
                    )}
                    {otherConversations.length > 0 && (
                      <section className="conversation-card-group" aria-labelledby="all-conversations-title">
                        <h3 id="all-conversations-title">{pinnedConversations.length ? 'All conversations' : 'Personal conversations'}</h3>
                        <div className="conversation-card-list">{otherConversations.map(renderConversationCard)}</div>
                      </section>
                    )}
                  </div>
                ) : (
                  <div className="conversation-list-state">
                    {search.trim()
                      ? 'No conversations match your search.'
                      : filter === 'unread'
                        ? 'You are all caught up.'
                        : conversations.length
                          ? 'Your cleared conversations will return when a new message arrives.'
                          : 'No personal chats yet. Find someone to say hello.'}
                    {!conversations.length && !search.trim() && (
                      <button type="button" className="button conversation-retry" onClick={() => setNewChatOpen(true)}>
                        <Plus size={15} />Start a conversation
                      </button>
                    )}
                  </div>
                )}
              </section>}

              {filter === 'groups' && (
                <section className="conversation-home-section" aria-labelledby="your-groups-title">
                  <div className="conversation-home-section-heading">
                    <h2 id="your-groups-title">Your Groups</h2>
                  </div>
                  <div className="conversation-groups-empty conversation-groups-empty-large">
                    <span className="conversation-groups-icon"><UsersRound size={22} /></span>
                    <div>
                      <strong>No group conversations yet</strong>
                      <p>Group chats are coming soon. Your personal conversations remain available in Personal.</p>
                    </div>
                  </div>
                </section>
              )}
            </>
          )}

          <div className="conversation-list-note">
            <span className="conversation-note-heart">♡</span>
            <span>Conversation pins stay on this device.</span>
          </div>
        </section>

        <footer className="app-footer"><span>YOUR CONVERSATION, YOURS ALONE</span><span>✦</span><span>TWOTALK</span></footer>
      </div>
      {actionMenu && (
        <ContextMenu items={actionItems} position={actionMenu.position} onClose={closeMenu} />
      )}
      {confirmationCopy && (
        <ConfirmDialog
          {...confirmationCopy}
          busy={deleting}
          onConfirm={deleteConversation}
          onCancel={() => !deleting && setConfirmation(null)}
        />
      )}
      {newChatOpen && (
        <NewChatDialog
          onClose={() => setNewChatOpen(false)}
          onSelect={(selectedUser) => startConversation(selectedUser._id)}
        />
      )}
      {photoUser && <ProfilePhotoViewer user={photoUser} onClose={() => setPhotoUser(null)} />}
    </aside>
  );
}
