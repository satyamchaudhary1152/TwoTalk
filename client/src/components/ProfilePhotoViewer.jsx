import { useEffect, useRef } from 'react';
import { UserRound, X } from 'lucide-react';

export default function ProfilePhotoViewer({ user, onClose }) {
  const closeButton = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const previousFocus = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeButton.current?.focus();
    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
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
      className="profile-photo-viewer"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        className="profile-photo-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={`${user?.displayName ?? 'Profile'} photo`}
        onClick={(event) => event.stopPropagation()}
      >
        <button ref={closeButton} type="button" className="profile-photo-close" aria-label="Close profile photo" onClick={onClose}>
          <X size={21} />
        </button>
        {user?.profilePicture ? (
          <img className="profile-photo-image" src={user.profilePicture} alt={`${user.displayName ?? 'User'}'s profile`} />
        ) : (
          <div className="profile-photo-fallback" aria-label="No profile photo">
            <UserRound size={52} strokeWidth={1.4} />
            <span>No profile photo</span>
          </div>
        )}
        <p className="profile-photo-name">{user?.displayName ?? 'Profile'}</p>
      </section>
    </div>
  );
}
