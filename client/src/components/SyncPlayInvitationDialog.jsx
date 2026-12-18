import { Headphones, Music } from 'lucide-react';

export default function SyncPlayInvitationDialog({ invitation, inviterName, busy, onAccept, onDecline }) {
  if (!invitation) return null;
  return (
    <div className="syncplay-invitation-backdrop">
      <section className="syncplay-invitation" role="dialog" aria-modal="true" aria-labelledby="syncplay-invitation-title">
        <div className="syncplay-invitation-art" aria-hidden="true"><Music size={25} /></div>
        <span className="settings-kicker">PRIVATE LISTENING INVITATION</span>
        <h2 id="syncplay-invitation-title">{inviterName} invited you to SyncPlay</h2>
        <p>Accept to join the shared session. Nothing will play until a licensed provider is connected and you authorize it.</p>
        <div className="syncplay-invitation-actions">
          <button type="button" className="button syncplay-secondary" disabled={busy} onClick={onDecline}>Decline</button>
          <button type="button" className="button syncplay-primary" disabled={busy} onClick={onAccept}>
            <Headphones size={16} /> Accept invitation
          </button>
        </div>
      </section>
    </div>
  );
}
