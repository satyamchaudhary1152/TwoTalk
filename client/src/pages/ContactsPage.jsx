import { useState } from 'react';
import { Link } from 'react-router-dom';
import { MessageCircle, RefreshCw, Search, UsersRound } from 'lucide-react';
import toast from 'react-hot-toast';
import NewChatDialog from '../components/NewChatDialog';
import { useAuthenticatedApp } from '../context/AuthenticatedAppContext';

export default function ContactsPage() {
  const {
    conversations,
    conversationLoading,
    conversationError,
    refreshConversation,
    startConversation
  } = useAuthenticatedApp();
  const [discoveryOpen, setDiscoveryOpen] = useState(false);

  function retryLoading() {
    refreshConversation().catch((error) => toast.error(error.message));
  }

  const visibleConversations = conversations.filter((conversation) => !conversation.historyHidden);

  return (
    <>
      <section className="directory-page contacts-page" aria-labelledby="contacts-title">
        <header className="directory-header">
          <span className="eyebrow">PEOPLE, NOT PROFILES</span>
          <h1 id="contacts-title">Contacts</h1>
          <p>Find someone by username, display name, or phone number and start a private conversation.</p>
        </header>

        <section className="directory-panel contacts-discovery">
          <span className="directory-empty-icon"><Search size={22} aria-hidden="true" /></span>
          <div>
            <span className="settings-kicker">FIND PEOPLE</span>
            <h2>Make a new connection</h2>
            <p>Phone discovery follows each person’s privacy settings. Phone numbers are never shown in search results.</p>
          </div>
          <button type="button" className="settings-primary-button" onClick={() => setDiscoveryOpen(true)}>
            <Search size={17} />Search people
          </button>
        </section>

        <section className="directory-panel" aria-label="Existing conversations">
          <div className="directory-panel-heading">
            <div>
              <span className="settings-kicker">ALREADY CONNECTED</span>
              <h2>Your conversations</h2>
            </div>
            <UsersRound size={20} aria-hidden="true" />
          </div>
          {conversationLoading && !visibleConversations.length ? (
            <p className="directory-state" role="status"><span className="spinner small" />Loading your conversations…</p>
          ) : conversationError && !visibleConversations.length ? (
            <div className="directory-state directory-state-error" role="alert">
              <p>{conversationError}</p>
              <button type="button" className="settings-secondary-button" onClick={retryLoading}>
                <RefreshCw size={16} />Try again
              </button>
            </div>
          ) : visibleConversations.length ? (
            <div className="directory-list">
              {visibleConversations.map((conversation) => (
                <article className="directory-person" key={conversation._id}>
                  <div className="directory-person-copy">
                    <strong>{conversation.otherUser.displayName}</strong>
                    <span>{conversation.otherUser.isOnline ? 'Online now' : 'Private conversation'}</span>
                  </div>
                  <Link className="directory-action" to={`/chat/${conversation._id}`} aria-label={`Message ${conversation.otherUser.displayName}`}>
                    <MessageCircle size={18} aria-hidden="true" />
                    <span>Message</span>
                  </Link>
                </article>
              ))}
            </div>
          ) : (
            <div className="directory-empty">
              <span className="directory-empty-icon"><UsersRound size={22} aria-hidden="true" /></span>
              <h3>Your connections will appear here</h3>
              <p>Search for someone to begin a private conversation.</p>
            </div>
          )}
        </section>
      </section>

      {discoveryOpen && (
        <NewChatDialog
          onClose={() => setDiscoveryOpen(false)}
          onSelect={(selectedUser) => startConversation(selectedUser._id)}
        />
      )}
    </>
  );
}
