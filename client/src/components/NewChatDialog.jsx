import { useEffect, useRef, useState } from 'react';
import { Search, X } from 'lucide-react';
import Avatar from './Avatar';
import { api } from '../services/api';

export default function NewChatDialog({ onClose, onSelect }) {
  const [query, setQuery] = useState('');
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selectingId, setSelectingId] = useState(null);
  const [profileRefresh, setProfileRefresh] = useState(0);
  const inputRef = useRef(null);

  useEffect(() => {
    inputRef.current?.focus();
    function onKeyDown(event) {
      if (event.key === 'Escape' && !selectingId) onClose();
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose, selectingId]);

  useEffect(() => {
    const refreshProfiles = () => setProfileRefresh((current) => current + 1);
    window.addEventListener('twotalk:profile-updated', refreshProfiles);
    return () => window.removeEventListener('twotalk:profile-updated', refreshProfiles);
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    let active = true;
    if (!trimmed) {
      setUsers([]);
      setError('');
      setLoading(false);
      return () => { active = false; };
    }
    setLoading(true);
    setError('');
    const timer = setTimeout(async () => {
      try {
        const { users: results = [] } = await api.get(`/users/search?q=${encodeURIComponent(trimmed)}`);
        if (active) setUsers(results);
      } catch (requestError) {
        if (active) setError(requestError.message);
      } finally {
        if (active) setLoading(false);
      }
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [profileRefresh, query]);

  async function selectUser(user) {
    setSelectingId(user._id);
    try {
      await onSelect(user);
      onClose();
    } catch (selectionError) {
      setError(selectionError.message);
      setSelectingId(null);
    }
  }

  return (
    <div
      className="modal-backdrop new-chat-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !selectingId) onClose();
      }}
    >
      <section className="new-chat-dialog" role="dialog" aria-modal="true" aria-labelledby="new-chat-title">
        <header className="new-chat-header">
          <div>
            <span className="eyebrow">A PRIVATE CONVERSATION</span>
            <h2 id="new-chat-title">Find someone</h2>
          </div>
          <button type="button" className="icon-button" aria-label="Close user search" onClick={onClose} disabled={Boolean(selectingId)}>
            <X size={20} />
          </button>
        </header>
        <label className="new-chat-search">
          <Search size={17} aria-hidden="true" />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search username, display name, or phone"
            autoComplete="off"
            maxLength={64}
          />
        </label>
        <div className="new-chat-results" aria-live="polite">
          {loading && <div className="new-chat-state"><span className="spinner small" />Searching…</div>}
          {error && <div className="new-chat-state new-chat-error" role="alert">{error}</div>}
          {!loading && !error && !query.trim() && (
            <div className="new-chat-state">Search by username, display name, or phone number with country code.</div>
          )}
          {!loading && !error && query.trim() && users.length === 0 && (
            <div className="new-chat-state">No users found.</div>
          )}
          {!error && users.map((user) => (
            <button
              key={user._id}
              type="button"
              className="new-chat-result"
              onClick={() => selectUser(user)}
              disabled={Boolean(selectingId)}
            >
              <Avatar user={user} size="md" />
              <span className="new-chat-result-copy">
                <strong>{user.displayName}</strong>
                <small>@{user.username}</small>
              </span>
              <span className={`presence-dot ${user.isOnline ? 'online' : ''}`} aria-label={user.isOnline ? 'Online' : 'Offline'} />
              {selectingId === user._id && <span className="spinner small" />}
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
