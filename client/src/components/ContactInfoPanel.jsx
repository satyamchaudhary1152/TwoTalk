import { useEffect, useRef } from 'react';
import { Phone, Video, X } from 'lucide-react';
import Avatar from './Avatar';

export default function ContactInfoPanel({
  user,
  presence,
  callDisabled,
  blocked,
  sharedMedia = [],
  nestedViewerOpen = false,
  onClose,
  onViewPhoto,
  onViewSharedMedia,
  onStartCall,
  onToggleBlock
}) {
  const closeButton = useRef(null);
  const panel = useRef(null);
  const onCloseRef = useRef(onClose);
  const nestedViewerOpenRef = useRef(nestedViewerOpen);
  onCloseRef.current = onClose;
  nestedViewerOpenRef.current = nestedViewerOpen;

  useEffect(() => {
    const previousFocus = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeButton.current?.focus();

    function handleKeyDown(event) {
      if (nestedViewerOpenRef.current) {
        if (event.key === 'Tab') {
          const viewer = document.querySelector('.profile-photo-viewer, .image-viewer');
          const focusable = Array.from(viewer?.querySelectorAll('button:not(:disabled), a[href]') ?? []);
          if (!focusable.length) return;
          const first = focusable[0];
          const last = focusable[focusable.length - 1];
          event.preventDefault();
          if (event.shiftKey && document.activeElement === first) last.focus();
          else if (!event.shiftKey && document.activeElement === last) first.focus();
        }
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = Array.from(panel.current?.querySelectorAll('button:not(:disabled)') ?? []);
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', handleKeyDown);
      previousFocus?.focus?.();
    };
  }, []);

  return (
    <div
      className="contact-info-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <aside
        ref={panel}
        id="contact-info-panel"
        className="contact-info-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="contact-info-title"
      >
        <header className="contact-info-panel-header">
          <div>
            <span className="eyebrow">YOUR CONVERSATION</span>
            <h2 id="contact-info-title">Contact info</h2>
          </div>
          <button
            ref={closeButton}
            type="button"
            className="icon-button quiet"
            aria-label="Close contact info"
            onClick={onClose}
          >
            <X size={20} />
          </button>
        </header>

        {user ? (
          <>
            <div className="contact-info-profile">
              {user.profilePicture ? (
                <button
                  type="button"
                  className="contact-info-photo-button"
                  aria-label={`View ${user.displayName || 'contact'} profile photo`}
                  onClick={onViewPhoto}
                >
                  <Avatar user={user} size="xl" />
                </button>
              ) : (
                <Avatar user={user} size="xl" />
              )}
              <h3>{user.displayName || 'Display name unavailable'}</h3>
              {user.username && <p>@{user.username}</p>}
            </div>

            <dl className="contact-info-details">
              <div>
                <dt>Presence</dt>
                <dd>{presence}</dd>
              </div>
            </dl>

            {sharedMedia.length > 0 && (
              <section className="contact-info-media" aria-labelledby="contact-info-media-title">
                <div className="contact-info-media-heading">
                  <h3 id="contact-info-media-title">Shared media</h3>
                  <span>Recent</span>
                </div>
                <div className="contact-info-media-grid">
                  {sharedMedia.map((media) => (
                    <button
                      key={media.id}
                      type="button"
                      aria-label="Open shared image"
                      onClick={() => onViewSharedMedia(media.url)}
                    >
                      <img src={media.url} alt="" loading="lazy" />
                    </button>
                  ))}
                </div>
              </section>
            )}

            <div className="contact-info-call-actions">
              <button
                type="button"
                className="settings-secondary-button"
                onClick={() => onStartCall('audio')}
                disabled={callDisabled}
              >
                <Phone size={17} aria-hidden="true" />
                Audio call
              </button>
              <button
                type="button"
                className="settings-secondary-button"
                onClick={() => onStartCall('video')}
                disabled={callDisabled}
              >
                <Video size={17} aria-hidden="true" />
                Video call
              </button>
            </div>

            <button
              type="button"
              className={blocked
                ? 'settings-secondary-button contact-info-block-button'
                : 'settings-danger-button contact-info-block-button'}
              onClick={onToggleBlock}
            >
              {blocked ? 'Unblock user' : 'Block user'}
            </button>
          </>
        ) : (
          <div className="contact-info-unavailable">
            <h3>Contact information unavailable</h3>
            <p>This conversation’s contact details could not be loaded.</p>
          </div>
        )}
      </aside>
    </div>
  );
}
