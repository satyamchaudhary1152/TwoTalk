import { useCallback, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { MessageCircleHeart, MoreHorizontal, Plus, RefreshCw, Search, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import Avatar from '../components/Avatar';
import ConfirmDialog from '../components/ConfirmDialog';
import ContextMenu, { getMenuPosition } from '../components/ContextMenu';
import NewChatDialog from '../components/NewChatDialog';
import ProfilePhotoViewer from '../components/ProfilePhotoViewer';
import { useAuth } from '../context/AuthContext';
import { useAuthenticatedApp } from '../context/AuthenticatedAppContext';
import { api } from '../services/api';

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
  if (partner.isOnline) return 'Online now';
  if (!partner.lastSeen) return 'Offline';
  const date = new Date(partner.lastSeen);
  if (Number.isNaN(date.getTime())) return 'Offline';
  return `Last seen ${date.toLocaleDateString([], { month: 'short', day: 'numeric' })}`;
}

export default function ConversationSidebar() {
  const { user } = useAuth();
  const location = useLocation();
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
  const [photoUser, setPhotoUser] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [actionMenu, setActionMenu] = useState(null);
  const [confirmation, setConfirmation] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const longPressTimer = useRef(null);
  const longPressTriggered = useRef(false);
  const touchOrigin = useRef(null);
  const closeMenu = useCallback(() => setActionMenu(null), []);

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
    showActions(conversation, getMenuPosition(event.clientX, event.clientY, 2));
  }

  function onConversationTouchStart(conversation, event) {
    const touch = event.touches[0];
    if (!touch) return;
    touchOrigin.current = { x: touch.clientX, y: touch.clientY };
    longPressTimer.current = setTimeout(() => {
      longPressTriggered.current = true;
      showActions(conversation, getMenuPosition(touch.clientX, touch.clientY, 2));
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
    if (!query) return true;
    return [
      conversation.otherUser.displayName,
      conversation.otherUser.username,
      conversation.lastMessage?.text
    ].some((value) => value?.toLocaleLowerCase().includes(query));
  });

  return (
    <aside className="conversation-sidebar" aria-label="Conversations">
      <div className="app-frame conversation-list-frame">
        <header className="conversation-list-header">
          <div className="header-brand">
            <span className="brand-mark"><MessageCircleHeart size={17} /></span>
            <span>twotalk<span className="brand-dot">.</span></span>
          </div>
          <div className="conversation-list-profile">
            <Avatar user={user} size="md" />
            <div>
              <strong>{user.displayName}</strong>
              <span>Your private space</span>
            </div>
            <button type="button" className="icon-button" aria-label="Open settings" onClick={openSettings}>
              <MoreHorizontal size={22} />
            </button>
          </div>
        </header>

        <section className="conversation-list-content" aria-labelledby="conversation-list-title">
          <div className="conversation-list-title-row">
            <div>
              <span className="eyebrow">PRIVATE CONNECTIONS</span>
              <h1 id="conversation-list-title">Conversations</h1>
            </div>
            <div className="conversation-list-title-actions">
              <span className="private-count">{visibleConversations.length} private {visibleConversations.length === 1 ? 'chat' : 'chats'}</span>
              <button type="button" className="new-chat-button" onClick={() => setNewChatOpen(true)}>
                <Plus size={16} /><span>New chat</span>
              </button>
              <button
                type="button"
                className="delete-all-button"
                onClick={() => openConfirmation('all')}
                disabled={!conversations.length || conversationLoading}
              >
                <Trash2 size={14} />Clear all for me
              </button>
            </div>
          </div>

          <label className="conversation-search">
            <Search size={17} aria-hidden="true" />
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search or start a new chat"
              aria-label="Search conversations"
            />
          </label>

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
            filteredConversations.length ? (
              <div className="conversation-card-list">
                {filteredConversations.map((conversation) => (
                  <article
                    key={conversation._id}
                    className={`conversation-card ${String(conversation._id) === activeConversationId ? 'conversation-card-active' : ''}`}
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
                      aria-current={String(conversation._id) === activeConversationId ? 'page' : undefined}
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
                        showActions(conversation, getMenuPosition(rect.right, rect.bottom, 2));
                      }}
                    >
                      <MoreHorizontal size={19} />
                    </button>
                  </article>
                ))}
              </div>
            ) : (
              <div className="conversation-list-state">
                {search.trim()
                  ? 'No conversations match your search.'
                  : conversations.length
                  ? 'Your cleared conversations will return when a new message arrives.'
                  : 'You do not have any private conversations yet. Search for someone to say hello.'}
                {!conversations.length && !search.trim() && (
                  <button type="button" className="button conversation-retry" onClick={() => setNewChatOpen(true)}>
                    <Plus size={15} />Start a conversation
                  </button>
                )}
              </div>
            )
          )}

          <div className="conversation-list-note">
            <span className="conversation-note-heart">♡</span>
            <span>Your conversation, yours alone.</span>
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
