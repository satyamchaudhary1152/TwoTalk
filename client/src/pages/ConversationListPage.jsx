import { useCallback, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { MessageCircleHeart, MoreHorizontal, RefreshCw, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import Avatar from '../components/Avatar';
import ConfirmDialog from '../components/ConfirmDialog';
import ContextMenu, { getMenuPosition } from '../components/ContextMenu';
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

export default function ConversationListPage() {
  const { user } = useAuth();
  const {
    conversation,
    conversationLoading,
    conversationError,
    accountMessagingUnavailable,
    refreshConversation,
    openSettings
  } = useAuthenticatedApp();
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

  function showActions(position) {
    if (!conversation?._id) return;
    setActionMenu({ conversationId: String(conversation._id), position });
  }

  function onConversationContextMenu(event) {
    event.preventDefault();
    showActions(getMenuPosition(event.clientX, event.clientY, 2));
  }

  function onConversationTouchStart(event) {
    const touch = event.touches[0];
    if (!touch) return;
    touchOrigin.current = { x: touch.clientX, y: touch.clientY };
    longPressTimer.current = setTimeout(() => {
      longPressTriggered.current = true;
      showActions(getMenuPosition(touch.clientX, touch.clientY, 2));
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
    setConfirmation({ scope });
  }

  async function deleteConversation() {
    if (!confirmation) return;
    setDeleting(true);
    try {
      if (confirmation.scope === 'all') {
        await api.delete('/conversations');
      } else {
        await api.delete(`/conversations/${conversation._id}`, { scope: confirmation.scope });
      }
      const completedScope = confirmation.scope;
      setConfirmation(null);
      toast.success(confirmation.scope === 'both'
        ? 'Conversation deleted for both of you'
        : 'Conversation deleted for you');
      refreshConversation().catch((error) => toast.error(`Deleted, but the conversation list could not refresh: ${error.message}`));
      if (completedScope === 'all') setActionMenu(null);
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

  return (
    <main className="chat-app conversation-list-app">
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
              <span className="eyebrow">JUST BETWEEN YOU TWO</span>
              <h1 id="conversation-list-title">Conversations</h1>
            </div>
            <div className="conversation-list-title-actions">
              <span className="private-count">{conversation?.historyHidden ? '0 private chats' : '1 private chat'}</span>
              <button
                type="button"
                className="delete-all-button"
                onClick={() => openConfirmation('all')}
                disabled={!conversation || conversationLoading}
              >
                <Trash2 size={14} />Clear all for me
              </button>
            </div>
          </div>

          {conversationLoading && !conversation ? (
            <div className="conversation-list-state" role="status">
              <span className="spinner" />Finding your conversation…
            </div>
          ) : conversationError && !conversation ? (
            <div className="conversation-list-state conversation-list-error" role="alert">
              <p>{conversationError}</p>
              {!accountMessagingUnavailable && (
                <button type="button" className="button conversation-retry" onClick={retryLoading} disabled={refreshing}>
                  <RefreshCw size={15} />{refreshing ? 'Trying again…' : 'Try again'}
                </button>
              )}
            </div>
          ) : conversation?.otherUser && !conversation.historyHidden ? (
            <article
              className="conversation-card"
              onContextMenu={onConversationContextMenu}
              onTouchStart={onConversationTouchStart}
              onTouchMove={onConversationTouchMove}
              onTouchEnd={cancelLongPress}
              onTouchCancel={cancelLongPress}
              onClick={onConversationClick}
            >
              <Link
                to={`/chat/${conversation._id}`}
                className="conversation-card-link"
                aria-label={`Open private chat with ${conversation.otherUser.displayName}`}
              >
                <div className="conversation-card-avatar">
                  <Avatar user={conversation.otherUser} size="xl" />
                  <span className={`presence-dot ${conversation.otherUser.isOnline ? 'online' : ''}`} />
                </div>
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
                aria-label="Conversation actions"
                aria-haspopup="menu"
                onClick={(event) => {
                  event.stopPropagation();
                  const rect = event.currentTarget.getBoundingClientRect();
                  showActions(getMenuPosition(rect.right, rect.bottom, 2));
                }}
              >
                <MoreHorizontal size={19} />
              </button>
            </article>
          ) : (
            <div className="conversation-list-state">
              {conversation?.historyHidden
                ? 'Your cleared conversation will return when a new message arrives.'
                : 'Your private conversation is not available yet.'}
            </div>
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
    </main>
  );
}
