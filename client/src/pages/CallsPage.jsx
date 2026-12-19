import { Link } from 'react-router-dom';
import { MessageCircle, PhoneCall, RefreshCw, Video } from 'lucide-react';
import toast from 'react-hot-toast';
import Avatar from '../components/Avatar';
import { useAuthenticatedApp } from '../context/AuthenticatedAppContext';

export default function CallsPage() {
  const {
    conversations,
    conversationLoading,
    conversationError,
    refreshConversation
  } = useAuthenticatedApp();

  function retryLoading() {
    refreshConversation().catch((error) => toast.error(error.message));
  }

  const visibleConversations = conversations.filter((conversation) => !conversation.historyHidden);

  return (
    <section className="directory-page calls-page" aria-labelledby="calls-title">
      <header className="directory-header">
        <span className="eyebrow">STAY CLOSE</span>
        <h1 id="calls-title">Calls</h1>
        <p>Start an audio or video call from any of your private conversations.</p>
      </header>

      <section className="directory-panel" aria-label="People you can call">
        <div className="directory-panel-heading">
          <div>
            <span className="settings-kicker">YOUR CONNECTIONS</span>
            <h2>Choose someone to call</h2>
          </div>
          <PhoneCall size={20} aria-hidden="true" />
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
                <Avatar user={conversation.otherUser} size="lg" />
                <div className="directory-person-copy">
                  <strong>{conversation.otherUser.displayName}</strong>
                  <span>{conversation.otherUser.isOnline ? 'Online now' : 'Available in your conversations'}</span>
                </div>
                <div className="directory-call-actions">
                  <Link
                    className="directory-call-action directory-call-action-audio"
                    to={`/chat/${conversation._id}`}
                    aria-label={`Open chat with ${conversation.otherUser.displayName} to start an audio call`}
                    title="Open chat to start an audio call"
                  >
                    <PhoneCall size={18} aria-hidden="true" />
                  </Link>
                  <Link
                    className="directory-call-action directory-call-action-video"
                    to={`/chat/${conversation._id}`}
                    aria-label={`Open chat with ${conversation.otherUser.displayName} to start a video call`}
                    title="Open chat to start a video call"
                  >
                    <Video size={18} aria-hidden="true" />
                  </Link>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className="directory-empty">
            <span className="directory-empty-icon"><PhoneCall size={22} aria-hidden="true" /></span>
            <h3>No conversations yet</h3>
            <p>Find someone first, then open your conversation to use the audio and video call controls.</p>
            <Link to="/contacts" className="settings-primary-button"><MessageCircle size={16} />Find people</Link>
          </div>
        )}
      </section>
    </section>
  );
}
