import { useEffect, useRef, useState } from 'react';
import {
  Bell, CalendarDays, Copy, ImagePlus, Link2, LogOut, MessageCircle,
  Search, Settings2, Trash2, UserPlus, X
} from 'lucide-react';
import toast from 'react-hot-toast';
import Avatar from './Avatar';
import ConfirmDialog from './ConfirmDialog';
import GroupAddMembersPanel from './GroupAddMembersPanel';
import { api } from '../services/api';

const MAX_IMAGE_SIZE_MB = Number(import.meta.env.VITE_MAX_IMAGE_SIZE_MB) || 5;

export default function GroupManagementPanel({
  group,
  currentUserId,
  initialSection = 'info',
  onClose,
  onRefresh,
  onDeleted,
  onSearch,
  onClear
}) {
  const [name, setName] = useState(group.name);
  const [description, setDescription] = useState(group.description ?? '');
  const [visibility, setVisibility] = useState(group.visibility);
  const [settings, setSettings] = useState(group.settings);
  const [saving, setSaving] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [addMembersOpen, setAddMembersOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [memberToRemove, setMemberToRemove] = useState(null);
  const [memberToTransfer, setMemberToTransfer] = useState(null);
  const [memberSearchOpen, setMemberSearchOpen] = useState(false);
  const [memberSearchQuery, setMemberSearchQuery] = useState('');
  const [shareLink, setShareLink] = useState('');
  const [busyAction, setBusyAction] = useState('');
  const [shared, setShared] = useState({ media: [], links: [] });
  const dialogRef = useRef(null);
  const closeRef = useRef(null);
  const avatarRef = useRef(null);
  const sectionRefs = useRef({});
  const memberSearchRef = useRef(null);

  const ownMember = group.members.find((member) => member._id === currentUserId);
  const isOwner = ownMember?.role === 'owner';
  const isManager = isOwner || ownMember?.role === 'admin';
  const canEditDetails = isManager || group.settings.memberCanEditGroup;
  const canInvite = isManager || group.settings.memberCanInvite;
  const filteredMembers = group.members.filter((member) => (
    !memberSearchQuery.trim()
    || `${member.displayName ?? ''} ${member.username ?? ''}`
      .toLowerCase()
      .includes(memberSearchQuery.trim().toLowerCase())
  ));
  const nestedDialogOpen = addMembersOpen
    || confirmDelete
    || confirmClear
    || confirmLeave
    || Boolean(memberToRemove)
    || Boolean(memberToTransfer);

  useEffect(() => {
    setName(group.name);
    setDescription(group.description ?? '');
    setVisibility(group.visibility);
    setSettings(group.settings);
  }, [group]);

  useEffect(() => {
    let active = true;
    api.get(`/groups/${group._id}/shared`)
      .then((result) => {
        if (active) setShared(result);
      })
      .catch((error) => toast.error(error.message));
    return () => { active = false; };
  }, [group._id]);

  useEffect(() => {
    const previousFocus = document.activeElement;
    closeRef.current?.focus();
    const timer = setTimeout(() => sectionRefs.current[initialSection]?.scrollIntoView({
      block: 'start',
      behavior: 'smooth'
    }), 0);
    function onKeyDown(event) {
      if (event.key === 'Escape' && !nestedDialogOpen) {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusable = Array.from(dialogRef.current?.querySelectorAll(
        'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled)'
      ) ?? []);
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
    document.addEventListener('keydown', onKeyDown);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('keydown', onKeyDown);
      previousFocus?.focus?.();
    };
  }, [initialSection, nestedDialogOpen, onClose]);

  async function saveIdentity(event) {
    event.preventDefault();
    if (!canEditDetails || saving) return;
    setSaving(true);
    try {
      await api.patch(`/groups/${group._id}`, isManager
        ? { name, description, visibility, settings }
        : { name, description });
      await onRefresh();
      toast.success('Group settings saved');
    } catch (error) {
      toast.error(error.message);
    } finally {
      setSaving(false);
    }
  }

  async function uploadAvatar(file) {
    if (!file || !canEditDetails) return;
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type)) {
      toast.error('Choose a JPG, PNG, WebP, or GIF image.');
      return;
    }
    if (file.size > MAX_IMAGE_SIZE_MB * 1024 * 1024) {
      toast.error(`Images must be no larger than ${MAX_IMAGE_SIZE_MB} MB.`);
      return;
    }
    setUploadingAvatar(true);
    try {
      const { image } = await api.upload('/uploads/image', file);
      await api.patch(`/groups/${group._id}`, {
        avatarUrl: image.url,
        avatarPublicId: image.publicId
      });
      await onRefresh();
      toast.success('Group avatar updated');
    } catch (error) {
      toast.error(error.message);
    } finally {
      setUploadingAvatar(false);
    }
  }

  async function createShareLink() {
    setBusyAction('link');
    try {
      const { invitationLink, expiresAt } = await api.post(`/groups/${group._id}/invitations`, { type: 'link' });
      const fullLink = new URL(invitationLink, window.location.origin).toString();
      setShareLink(fullLink);
      await onRefresh();
      toast.success(`Invitation link created. Expires ${new Date(expiresAt).toLocaleDateString()}.`);
    } catch (error) {
      toast.error(error.message);
    } finally {
      setBusyAction('');
    }
  }

  async function copyShareLink() {
    try {
      await navigator.clipboard.writeText(shareLink);
      toast.success('Invite link copied');
    } catch {
      toast.error('Copy is unavailable. Select and copy the link.');
    }
  }

  async function updateRole(member, role) {
    setBusyAction(member._id);
    try {
      await api.patch(`/groups/${group._id}/members/${member._id}`, { role });
      await onRefresh();
      toast.success(`${member.displayName} is now ${role === 'admin' ? 'an admin' : 'a member'}`);
    } catch (error) {
      toast.error(error.message);
    } finally {
      setBusyAction('');
    }
  }

  function requestRemoveMember(member) {
    setMemberToRemove(member);
  }

  async function removeMember() {
    const member = memberToRemove;
    if (!member) return;
    setBusyAction(member._id);
    try {
      await api.delete(`/groups/${group._id}/members/${member._id}`);
      await onRefresh();
      toast.success(`${member.displayName} removed`);
      setMemberToRemove(null);
    } catch (error) {
      toast.error(error.message);
    } finally {
      setBusyAction('');
    }
  }

  function requestTransferOwnership(member) {
    setMemberToTransfer(member);
  }

  async function transferOwnership() {
    const member = memberToTransfer;
    if (!member) return;
    setBusyAction(member._id);
    try {
      await api.post(`/groups/${group._id}/transfer-ownership`, { userId: member._id });
      await onRefresh();
      toast.success(`Ownership transferred to ${member.displayName}`);
      setMemberToTransfer(null);
    } catch (error) {
      toast.error(error.message);
    } finally {
      setBusyAction('');
    }
  }

  async function updatePersonalPreference(event) {
    const { name: field, value, checked } = event.target;
    try {
      await api.patch(`/groups/${group._id}/me`, field === 'studyActivityVisible'
        ? { studyActivityVisible: checked }
        : { notificationLevel: value });
      await onRefresh();
    } catch (error) {
      toast.error(error.message);
    }
  }

  async function leaveGroup() {
    setBusyAction('leave');
    try {
      await api.post(`/groups/${group._id}/leave`, {});
      toast.success('You left the group');
      onDeleted();
    } catch (error) {
      toast.error(error.message);
      setBusyAction('');
    }
  }

  async function deleteGroup() {
    setBusyAction('delete');
    try {
      await api.delete(`/groups/${group._id}`);
      toast.success('Group deleted');
      onDeleted();
    } catch (error) {
      toast.error(error.message);
      setBusyAction('');
      setConfirmDelete(false);
    }
  }

  async function revokeInvitation(invitation) {
    try {
      await api.delete(`/groups/${group._id}/invitations/${invitation.id}`);
      await onRefresh();
      toast.success('Invitation revoked');
    } catch (error) {
      toast.error(error.message);
    }
  }

  async function clearChat() {
    setBusyAction('clear');
    try {
      await api.delete(`/groups/${group._id}/messages`);
      onClear?.();
      setConfirmClear(false);
      toast.success('Chat cleared for you');
    } catch (error) {
      toast.error(error.message);
    } finally {
      setBusyAction('');
    }
  }

  const identityUser = { displayName: group.name, profilePicture: group.avatarUrl };

  return (
    <>
      <div className="groups-management-backdrop" onMouseDown={(event) => {
        if (event.target === event.currentTarget && !saving && !busyAction && !nestedDialogOpen) onClose();
      }}>
        <section ref={dialogRef} className="groups-management-panel" role="dialog" aria-modal="true" aria-labelledby="group-management-title">
          <header className="groups-management-header">
            <div className="groups-management-title">
              <Avatar user={identityUser} size="lg" />
              <div>
                <span className="settings-kicker">GROUP SETTINGS</span>
                <h2 id="group-management-title">{group.name}</h2>
              </div>
            </div>
            <button ref={closeRef} type="button" className="groups-icon-button" aria-label="Close group settings" onClick={onClose}>
              <X size={19} aria-hidden="true" />
            </button>
          </header>

          <div className="groups-management-content">
            <section ref={(element) => { sectionRefs.current.info = element; }} className="groups-management-section groups-info-section">
              <div className="groups-info-summary">
                <div className="groups-info-avatar">
                  <Avatar user={identityUser} size="xl" />
                  {canEditDetails && (
                    <>
                      <input
                        ref={avatarRef}
                        type="file"
                        accept="image/jpeg,image/png,image/webp,image/gif"
                        hidden
                        onChange={(event) => {
                          const file = event.target.files?.[0];
                          event.target.value = '';
                          uploadAvatar(file);
                        }}
                      />
                      <button type="button" className="groups-avatar-button" onClick={() => avatarRef.current?.click()} disabled={uploadingAvatar}>
                        <ImagePlus size={15} />{uploadingAvatar ? 'Uploading…' : 'Change avatar'}
                      </button>
                    </>
                  )}
                </div>
                <div>
                  <strong>{group.name}</strong>
                  <span>{group.memberCount} members · {ownMember?.role ?? 'Member'}</span>
                  <small><CalendarDays size={14} />Created {new Date(group.createdAt).toLocaleDateString()}</small>
                </div>
              </div>
              {canEditDetails ? (
                <form className="groups-info-form" onSubmit={saveIdentity}>
                  <label>Group name<input value={name} onChange={(event) => setName(event.target.value)} maxLength={60} required /></label>
                  <label>Description<textarea value={description} onChange={(event) => setDescription(event.target.value)} maxLength={500} rows={2} /></label>
                  <button className="settings-primary-button" type="submit" disabled={saving}>
                    {saving ? 'Saving…' : 'Save group information'}
                  </button>
                </form>
              ) : (
                <p className="groups-description">{group.description || 'No group description.'}</p>
              )}
            </section>

            <section ref={(element) => { sectionRefs.current.add = element; }} className="groups-management-section groups-action-section">
              <div>
                <span className="settings-kicker">ADD MEMBERS</span>
                <h3>Grow this group</h3>
              </div>
              <button type="button" className="settings-primary-button" onClick={() => setAddMembersOpen(true)} disabled={!canInvite}>
                <UserPlus size={16} />Add members
              </button>
              {!canInvite && <p className="groups-helper">Only administrators can add members.</p>}
            </section>

            <section ref={(element) => { sectionRefs.current.members = element; }} className="groups-management-section">
              <div className="groups-section-heading">
                <div><span className="settings-kicker">MEMBERS</span><h3>{group.memberCount}/{group.memberLimit}</h3></div>
                <button type="button" className="groups-icon-button" aria-label="Find member" onClick={() => {
                  setMemberSearchOpen((open) => !open);
                  setMemberSearchQuery('');
                  setTimeout(() => memberSearchRef.current?.focus(), 0);
                }}>
                  <Search size={18} />
                </button>
              </div>
              {memberSearchOpen && (
                <div className="groups-member-search">
                  <Search size={16} />
                  <input
                    ref={memberSearchRef}
                    value={memberSearchQuery}
                    onChange={(event) => setMemberSearchQuery(event.target.value)}
                    placeholder="Find a member"
                    aria-label="Find a member"
                  />
                  <button type="button" aria-label="Clear member search" onClick={() => {
                    setMemberSearchQuery('');
                    memberSearchRef.current?.focus();
                  }}><X size={15} /></button>
                </div>
              )}
              {memberSearchOpen && filteredMembers.length === 0 && (
                <p className="groups-helper">No member matches your search.</p>
              )}
              <div className="groups-member-list">
                {filteredMembers.map((member) => (
                  <article className="groups-member-row" key={member._id}>
                    <Avatar user={member} size="md" />
                    <div className="groups-member-copy">
                      <strong>{member.displayName}{member._id === currentUserId ? ' (you)' : ''}</strong>
                      <span>@{member.username} · <b>{member.role}</b>{member.isOnline ? ' · online' : ''}</span>
                    </div>
                    {isOwner && member._id !== currentUserId && (
                      <div className="groups-member-controls">
                        <select aria-label={`Role for ${member.displayName}`} value={member.role} onChange={(event) => updateRole(member, event.target.value)} disabled={Boolean(busyAction)}>
                          <option value="member">Member</option>
                          <option value="admin">Admin</option>
                        </select>
                        <button type="button" onClick={() => requestTransferOwnership(member)} disabled={Boolean(busyAction)}>Transfer</button>
                        <button type="button" onClick={() => requestRemoveMember(member)} disabled={Boolean(busyAction)}>Remove</button>
                      </div>
                    )}
                    {ownMember?.role === 'admin' && member.role === 'member' && (
                      <button type="button" className="groups-remove-button" onClick={() => requestRemoveMember(member)} disabled={Boolean(busyAction)}>Remove</button>
                    )}
                  </article>
                ))}
              </div>
            </section>

            <section ref={(element) => { sectionRefs.current.invitations = element; }} className="groups-management-section">
              <div className="groups-section-heading">
                <div><span className="settings-kicker">INVITATIONS</span><h3>Pending invitations</h3></div>
                <Link2 size={19} />
              </div>
              {canInvite && (
                <button type="button" className="settings-secondary-button" onClick={createShareLink} disabled={busyAction === 'link'}>
                  <Link2 size={16} />{busyAction === 'link' ? 'Creating…' : 'Create invitation link'}
                </button>
              )}
              {shareLink && (
                <div className="groups-share-link">
                  <input aria-label="Invitation link" readOnly value={shareLink} onFocus={(event) => event.target.select()} />
                  <button type="button" className="groups-icon-button" aria-label="Copy invitation link" onClick={copyShareLink}><Copy size={16} /></button>
                </div>
              )}
              {group.invitations.length ? (
                <div className="groups-pending-invitations">
                  {group.invitations.map((invitation) => (
                    <div key={invitation.id}>
                      <span>{invitation.invitedUserId ? 'Direct invitation' : 'Invitation link'} · expires {new Date(invitation.expiresAt).toLocaleDateString()}</span>
                      <button type="button" onClick={() => revokeInvitation(invitation)}>Revoke</button>
                    </div>
                  ))}
                </div>
              ) : <p className="groups-helper">No pending invitations.</p>}
            </section>

            {isManager && (
              <section ref={(element) => { sectionRefs.current.permissions = element; }} className="groups-management-section">
                <div className="groups-section-heading">
                  <div><span className="settings-kicker">PERMISSIONS</span><h3>Group permissions</h3></div>
                  <Settings2 size={19} />
                </div>
                <label className="groups-toggle-row"><input type="checkbox" checked={settings.memberCanEditGroup} onChange={(event) => setSettings((current) => ({ ...current, memberCanEditGroup: event.target.checked }))} />Members can edit group information</label>
                <label className="groups-toggle-row"><input type="checkbox" checked={settings.memberCanSendMessages !== false} onChange={(event) => setSettings((current) => ({ ...current, memberCanSendMessages: event.target.checked }))} />Members can send messages</label>
                <label className="groups-toggle-row"><input type="checkbox" checked={settings.memberCanInvite} onChange={(event) => setSettings((current) => ({ ...current, memberCanInvite: event.target.checked }))} />Members can add members</label>
                <label className="groups-toggle-row"><input type="checkbox" checked={settings.memberCanCreateInviteLinks === true} onChange={(event) => setSettings((current) => ({ ...current, memberCanCreateInviteLinks: event.target.checked }))} />Members can create invitation links</label>
                <label className="groups-select-row">Join policy<select value={visibility} onChange={(event) => setVisibility(event.target.value)}><option value="private">Private invitations only</option><option value="invite">Allow invitation links</option></select></label>
                <button type="button" className="settings-primary-button" onClick={saveIdentity} disabled={saving}>{saving ? 'Saving…' : 'Save permissions'}</button>
              </section>
            )}

            <section className="groups-management-section">
              <div className="groups-section-heading">
                <div><span className="settings-kicker">NOTIFICATIONS</span><h3>Personal preferences</h3></div>
                <Bell size={19} />
              </div>
              <label className="groups-toggle-row"><input type="checkbox" name="studyActivityVisible" checked={ownMember?.studyActivityVisible !== false} onChange={updatePersonalPreference} />Share study activity</label>
              <label className="groups-select-row">Group notifications<select name="notificationLevel" value={ownMember?.notificationLevel ?? 'all'} onChange={updatePersonalPreference}><option value="all">All activity</option><option value="mentions">Mentions only</option><option value="muted">Muted</option></select></label>
            </section>

            <section className="groups-management-section">
              <div className="groups-section-heading">
                <div><span className="settings-kicker">SHARED CONTENT</span><h3>Media & links</h3></div>
                <MessageCircle size={19} />
              </div>
              {shared.media.length ? <div className="groups-media-grid">{shared.media.slice(0, 8).map((item) => <img key={item._id} src={item.imageUrl} alt="" />)}</div> : <p className="groups-helper">No shared media.</p>}
              {shared.links.length ? <div className="groups-link-list">{shared.links.slice(0, 8).map((item) => <a key={item._id} href={item.url} target="_blank" rel="noreferrer">{item.url}</a>)}</div> : <p className="groups-helper">No shared links.</p>}
            </section>

            <section className="groups-management-section">
              <div className="groups-section-heading">
                <div><span className="settings-kicker">CHAT MANAGEMENT</span><h3>Search & history</h3></div>
                <Search size={19} />
              </div>
              <button type="button" className="settings-secondary-button" onClick={() => { onSearch(); onClose(); }}><Search size={16} />Search messages</button>
              <button type="button" className="settings-secondary-button" onClick={() => setConfirmClear(true)}><Trash2 size={16} />Clear chat for me</button>
            </section>
          </div>

          <footer className="groups-management-footer">
            {!isOwner && <button type="button" className="groups-danger-button" onClick={() => setConfirmLeave(true)} disabled={Boolean(busyAction)}><LogOut size={16} />Leave group</button>}
            {isOwner && <button type="button" className="groups-danger-button" onClick={() => setConfirmDelete(true)} disabled={Boolean(busyAction)}><Trash2 size={16} />Delete group</button>}
          </footer>
        </section>
      </div>

      {addMembersOpen && (
        <GroupAddMembersPanel
          group={group}
          onClose={() => setAddMembersOpen(false)}
          onInvited={async () => {
            await onRefresh();
            setAddMembersOpen(false);
          }}
        />
      )}
      {confirmDelete && (
        <ConfirmDialog title="Delete this group?" message="The group will be hidden and its history preserved. This action cannot be undone." confirmLabel="Delete group" busyLabel="Deleting…" busy={busyAction === 'delete'} onConfirm={deleteGroup} onCancel={() => setConfirmDelete(false)} />
      )}
      {confirmClear && (
        <ConfirmDialog title="Clear chat for you?" message="This hides messages from your view only. Other members will keep their history." confirmLabel="Clear chat" busyLabel="Clearing…" busy={busyAction === 'clear'} onConfirm={clearChat} onCancel={() => setConfirmClear(false)} />
      )}
      {memberToRemove && (
        <ConfirmDialog
          title={`Remove ${memberToRemove.displayName}?`}
          message="This member will lose access to the group and future group events."
          confirmLabel="Remove member"
          busyLabel="Removing…"
          busy={busyAction === memberToRemove._id}
          onConfirm={removeMember}
          onCancel={() => setMemberToRemove(null)}
        />
      )}
      {memberToTransfer && (
        <ConfirmDialog
          title={`Transfer ownership to ${memberToTransfer.displayName}?`}
          message="You will become an admin and cannot undo this action from this dialog."
          confirmLabel="Transfer ownership"
          busyLabel="Transferring…"
          busy={busyAction === memberToTransfer._id}
          onConfirm={transferOwnership}
          onCancel={() => setMemberToTransfer(null)}
        />
      )}
      {confirmLeave && (
        <ConfirmDialog
          title="Leave this group?"
          message="You will lose access to the group and its messages."
          confirmLabel="Leave group"
          busyLabel="Leaving…"
          busy={busyAction === 'leave'}
          onConfirm={leaveGroup}
          onCancel={() => setConfirmLeave(false)}
        />
      )}
    </>
  );
}
