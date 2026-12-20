import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check, Clock3, ImagePlus, Plus, RefreshCw, Shield, UsersRound, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { api } from '../services/api';
import StudyDashboard from '../components/StudyDashboard';
import NewChatDialog from '../components/NewChatDialog';

export default function GroupsPage() {
  const [groups, setGroups] = useState([]);
  const [invitations, setInvitations] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [visibility, setVisibility] = useState('private');
  const [invitationBusyIds, setInvitationBusyIds] = useState([]);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [initialMembers, setInitialMembers] = useState([]);
  const [avatarFile, setAvatarFile] = useState(null);
  const [avatarUploading, setAvatarUploading] = useState(false);
  const avatarRef = useRef(null);
  const invitationBusyRef = useRef(new Set());

  const loadGroups = useCallback(async () => {
    setError('');
    try {
      const [groupResult, invitationResult] = await Promise.all([
        api.get('/groups'),
        api.get('/groups/invitations/received')
      ]);
      setGroups(groupResult.groups ?? []);
      setInvitations(invitationResult.invitations ?? []);
    } catch (loadError) {
      setError(loadError.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([api.get('/groups'), api.get('/groups/invitations/received')])
      .then(([groupResult, invitationResult]) => {
        if (!active) return;
        setGroups(groupResult.groups ?? []);
        setInvitations(invitationResult.invitations ?? []);
        setLoading(false);
      })
      .catch((loadError) => {
        if (!active) return;
        setError(loadError.message);
        setLoading(false);
      });
    return () => { active = false; };
  }, [loadGroups]);

  async function createGroup(event) {
    event.preventDefault();
    if (!name.trim() || creating) return;
    setCreating(true);
    try {
      let avatar = {};
      if (avatarFile) {
        setAvatarUploading(true);
        const { image } = await api.upload('/uploads/image', avatarFile);
        avatar = { avatarUrl: image.url, avatarPublicId: image.publicId };
      }
      const { group } = await api.post('/groups', {
        name,
        description,
        visibility,
        inviteUserIds: initialMembers.map((member) => member._id),
        ...avatar
      });
      setGroups((current) => [group, ...current]);
      setName('');
      setDescription('');
      setVisibility('private');
      setInitialMembers([]);
      setAvatarFile(null);
      setCreateOpen(false);
      toast.success('Group created');
    } catch (createError) {
      toast.error(createError.message);
    } finally {
      setAvatarUploading(false);
      setCreating(false);
    }
  }

  async function acceptInvitation(invitation) {
    if (invitationBusyRef.current.has(invitation.id)) return;
    invitationBusyRef.current.add(invitation.id);
    setInvitationBusyIds((current) => [...current, invitation.id]);
    try {
      await api.post(`/groups/invitations/${invitation.id}/accept`, {});
      setInvitations((current) => current.filter((item) => item.id !== invitation.id));
      await loadGroups();
      toast.success(`Joined ${invitation.group.name}`);
    } catch (acceptError) {
      toast.error(acceptError.message);
    } finally {
      invitationBusyRef.current.delete(invitation.id);
      setInvitationBusyIds((current) => current.filter((id) => id !== invitation.id));
    }
  }

  async function declineInvitation(invitation) {
    if (invitationBusyRef.current.has(invitation.id)) return;
    invitationBusyRef.current.add(invitation.id);
    setInvitationBusyIds((current) => [...current, invitation.id]);
    try {
      await api.post(`/groups/invitations/${invitation.id}/decline`, {});
      setInvitations((current) => current.filter((item) => item.id !== invitation.id));
    } catch (declineError) {
      toast.error(declineError.message);
    } finally {
      invitationBusyRef.current.delete(invitation.id);
      setInvitationBusyIds((current) => current.filter((id) => id !== invitation.id));
    }
  }

  return (
    <section className="directory-page groups-page" aria-labelledby="groups-title">
      <header className="directory-header groups-header">
        <div>
          <span className="eyebrow">STUDY TOGETHER</span>
          <h1 id="groups-title">Your Groups</h1>
          <p>Make progress together with focused, supportive study groups.</p>
        </div>
        <button
          type="button"
          className="settings-primary-button"
          onClick={() => setCreateOpen((open) => !open)}
          aria-expanded={createOpen}
        >
          <Plus size={17} aria-hidden="true" />
          {createOpen ? 'Close form' : 'Create group'}
        </button>
      </header>

      <div className="groups-page-layout">
        <StudyDashboard />

        <div className="groups-page-content">
          {createOpen && (
            <div className="groups-create-backdrop" onMouseDown={(event) => {
              if (event.target === event.currentTarget && !creating) setCreateOpen(false);
            }}>
              <section className="groups-create-dialog" role="dialog" aria-modal="true" aria-labelledby="create-group-title">
                <form className="directory-panel groups-create-form" onSubmit={createGroup}>
          <div className="directory-panel-heading">
            <div>
              <span className="settings-kicker">NEW SPACE</span>
              <h2 id="create-group-title">Create a study group</h2>
            </div>
            <UsersRound size={20} aria-hidden="true" />
          </div>
          <label>
            Group name
            <input
              autoFocus
              required
              maxLength={60}
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="e.g. Biology study circle"
            />
          </label>
          <div className="groups-create-avatar">
            <input
              ref={avatarRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              hidden
              onChange={(event) => setAvatarFile(event.target.files?.[0] ?? null)}
            />
            <button type="button" className="settings-secondary-button" onClick={() => avatarRef.current?.click()} disabled={avatarUploading}>
              <ImagePlus size={16} />{avatarUploading ? 'Uploading…' : avatarFile ? avatarFile.name : 'Add group avatar'}
            </button>
          </div>
          <div className="groups-create-invitations">
            <div>
              <strong>Invite initial members</strong>
              <span>Optional. You can invite people later.</span>
            </div>
            <button type="button" className="settings-secondary-button" onClick={() => setInviteOpen(true)}>
              <Plus size={16} aria-hidden="true" />Add people
            </button>
            {initialMembers.length > 0 && (
              <div className="groups-create-member-list">
                {initialMembers.map((member) => (
                  <span key={member._id}>
                    {member.displayName}
                    <button type="button" aria-label={`Remove ${member.displayName}`} onClick={() => setInitialMembers((current) => current.filter((item) => item._id !== member._id))}>
                      <X size={14} />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
          <label>
            Description <span>(optional)</span>
            <textarea
              maxLength={500}
              rows={3}
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="What are you working toward?"
            />
          </label>
          <fieldset>
            <legend>Who can join?</legend>
            <label>
              <input
                type="radio"
                name="group-visibility"
                value="private"
                checked={visibility === 'private'}
                onChange={() => setVisibility('private')}
              />
              <span><strong>Private</strong><small>Members can invite people directly.</small></span>
            </label>
            <label>
              <input
                type="radio"
                name="group-visibility"
                value="invite"
                checked={visibility === 'invite'}
                onChange={() => setVisibility('invite')}
              />
              <span><strong>Invite link</strong><small>Admins can create expiring, single-use links.</small></span>
            </label>
          </fieldset>
          <div className="groups-form-actions">
            <button type="button" className="settings-secondary-button" onClick={() => setCreateOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="settings-primary-button" disabled={creating || !name.trim()}>
              <Plus size={16} aria-hidden="true" />
              {creating ? 'Creating…' : 'Create group'}
            </button>
          </div>
                </form>
              </section>
            </div>
          )}

          {invitations.length > 0 && (
            <section className="directory-panel" aria-labelledby="group-invitations-title">
          <div className="directory-panel-heading">
            <div>
              <span className="settings-kicker">INVITATIONS</span>
              <h2 id="group-invitations-title">You’re invited</h2>
            </div>
            <Clock3 size={20} aria-hidden="true" />
          </div>
          <div className="groups-list">
            {invitations.map((invitation) => (
              <article className="groups-card groups-invitation" key={invitation.id}>
                <span className="groups-card-icon"><UsersRound size={21} aria-hidden="true" /></span>
                <div className="groups-card-copy">
                  <strong>{invitation.group.name}</strong>
                  <span>Invitation expires {new Date(invitation.expiresAt).toLocaleDateString()}</span>
                </div>
                <div className="groups-card-actions">
                  <button
                    type="button"
                    className="groups-icon-button"
                    aria-label={`Decline invitation to ${invitation.group.name}`}
                    onClick={() => declineInvitation(invitation)}
                    disabled={invitationBusyIds.includes(invitation.id)}
                  >
                    <X size={17} aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    className="groups-icon-button is-primary"
                    aria-label={`Accept invitation to ${invitation.group.name}`}
                    onClick={() => acceptInvitation(invitation)}
                    disabled={invitationBusyIds.includes(invitation.id)}
                  >
                    <Check size={17} aria-hidden="true" />
                  </button>
                </div>
              </article>
            ))}
          </div>
          {inviteOpen && (
            <NewChatDialog
              onClose={() => setInviteOpen(false)}
              onSelect={async (user) => {
                setInitialMembers((current) => current.some((item) => item._id === user._id)
                  ? current
                  : [...current, user]);
              }}
            />
          )}
            </section>
          )}

          <section className="directory-panel" aria-labelledby="your-groups-title">
        <div className="directory-panel-heading">
          <div>
            <span className="settings-kicker">YOUR STUDY SPACES</span>
            <h2 id="your-groups-title">Groups you belong to</h2>
          </div>
          <UsersRound size={20} aria-hidden="true" />
        </div>
        {loading && !groups.length ? (
          <p className="directory-state" role="status"><span className="spinner small" />Loading your groups…</p>
        ) : error && !groups.length ? (
          <div className="directory-state directory-state-error" role="alert">
            <p>{error}</p>
            <button type="button" className="settings-secondary-button" onClick={loadGroups}>
              <RefreshCw size={16} aria-hidden="true" />Try again
            </button>
          </div>
        ) : groups.length ? (
          <div className="groups-list">
            {groups.map((group) => (
              <Link className="groups-card" to={`/groups/${group._id}`} key={group._id}>
                <span className="groups-card-icon"><UsersRound size={21} aria-hidden="true" /></span>
                <div className="groups-card-copy">
                  <strong>{group.name}</strong>
                  <span>{group.description || `${group.memberCount} members`}</span>
                </div>
                <span className="groups-card-meta">
                  <span><Shield size={14} aria-hidden="true" />{group.memberCount}/{group.memberLimit}</span>
                  {group.unreadCount > 0 && <span className="groups-unread-count">{group.unreadCount} unread</span>}
                  <ArrowRight size={17} aria-hidden="true" />
                </span>
              </Link>
            ))}
          </div>
        ) : (
          <div className="directory-empty groups-empty">
            <span className="directory-empty-icon"><UsersRound size={22} aria-hidden="true" /></span>
            <h3>Your study group starts here</h3>
            <p>Create a private group, invite a few people, and keep your study momentum going.</p>
            <button type="button" className="settings-primary-button" onClick={() => setCreateOpen(true)}>
              <Plus size={16} aria-hidden="true" />Create your first group
            </button>
          </div>
        )}
          </section>
        </div>
      </div>
    </section>
  );
}
