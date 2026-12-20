import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, UserPlus, X } from 'lucide-react';
import toast from 'react-hot-toast';
import Avatar from './Avatar';
import { api } from '../services/api';

export default function GroupAddMembersPanel({ group, onClose, onInvited }) {
  const [query, setQuery] = useState('');
  const [users, setUsers] = useState([]);
  const [selectedIds, setSelectedIds] = useState([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const inputRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const existingIds = useMemo(
    () => new Set(group.members.map((member) => String(member._id))),
    [group.members]
  );
  const selectedUsers = users.filter((user) => selectedIds.includes(user._id));

  useEffect(() => {
    const previousFocus = document.activeElement;
    inputRef.current?.focus();
    function handleKeyDown(event) {
      if (event.key === 'Escape' && !submitting) {
        event.preventDefault();
        onCloseRef.current();
      }
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      previousFocus?.focus?.();
    };
  }, [submitting]);

  useEffect(() => {
    const trimmed = query.trim();
    let active = true;
    if (!trimmed) {
      setUsers([]);
      setLoading(false);
      return () => { active = false; };
    }
    setLoading(true);
    const timer = setTimeout(async () => {
      try {
        const result = await api.get(`/users/search?q=${encodeURIComponent(trimmed)}`);
        if (active) setUsers(result.users ?? []);
      } catch (error) {
        if (active) toast.error(error.message);
      } finally {
        if (active) setLoading(false);
      }
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query]);

  function toggleUser(user) {
    if (existingIds.has(String(user._id))) return;
    setSelectedIds((current) => current.includes(user._id)
      ? current.filter((id) => id !== user._id)
      : [...current, user._id]);
  }

  async function inviteSelected() {
    if (!selectedIds.length || submitting) return;
    setSubmitting(true);
    let invitedCount = 0;
    try {
      for (const userId of selectedIds) {
        await api.post(`/groups/${group._id}/invitations`, { type: 'direct', userId });
        invitedCount += 1;
      }
      toast.success(`${invitedCount} invitation${invitedCount === 1 ? '' : 's'} sent`);
      await onInvited();
    } catch (error) {
      toast.error(error.message);
      await onInvited();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="groups-add-members-backdrop" onMouseDown={(event) => {
      if (event.target === event.currentTarget && !submitting) onClose();
    }}>
      <section className="groups-add-members-panel" role="dialog" aria-modal="true" aria-labelledby="add-members-title">
        <header>
          <div><span className="settings-kicker">ADD MEMBERS</span><h2 id="add-members-title">Invite people to {group.name}</h2></div>
          <button type="button" className="groups-icon-button" aria-label="Close add members" onClick={onClose} disabled={submitting}><X size={19} /></button>
        </header>
        <label className="groups-add-members-search">
          <Search size={17} />
          <input ref={inputRef} type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search name or username" maxLength={64} />
        </label>
        {selectedUsers.length > 0 && (
          <div className="groups-selected-members">
            {selectedUsers.map((user) => (
              <button type="button" key={user._id} onClick={() => toggleUser(user)}>
                <Avatar user={user} size="xs" />{user.displayName}<X size={14} />
              </button>
            ))}
          </div>
        )}
        <div className="groups-add-members-results" aria-live="polite">
          {loading && <p className="groups-helper">Searching…</p>}
          {!loading && query.trim() && users.length === 0 && <p className="groups-helper">No users found.</p>}
          {!loading && users.map((user) => {
            const existing = existingIds.has(String(user._id));
            const selected = selectedIds.includes(user._id);
            return (
              <button type="button" key={user._id} className={selected ? 'is-selected' : ''} onClick={() => toggleUser(user)} disabled={existing || submitting}>
                <Avatar user={user} size="md" />
                <span><strong>{user.displayName}</strong><small>@{user.username}</small></span>
                <span>{existing ? 'Already a member' : selected ? 'Selected' : 'Add'}</span>
              </button>
            );
          })}
        </div>
        <footer>
          <button type="button" className="settings-secondary-button" onClick={onClose} disabled={submitting}>Cancel</button>
          <button type="button" className="settings-primary-button" onClick={inviteSelected} disabled={!selectedIds.length || submitting}>
            <UserPlus size={16} />{submitting ? 'Inviting…' : `Add ${selectedIds.length || ''} member${selectedIds.length === 1 ? '' : 's'}`}
          </button>
        </footer>
      </section>
    </div>
  );
}
