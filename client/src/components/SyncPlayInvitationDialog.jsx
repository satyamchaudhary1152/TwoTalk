import { Headphones, Music } from 'lucide-react';

export default function SyncPlayInvitationDialog({ invitation, inviterName, busy, onAccept, onDecline }) {
  if (!invitation) return null;
  return (
    <div className="syncplay-invitation-backdrop">
      <section className="syncplay-invitation" role="dialog" aria-modal="true" aria-labelledby="syncplay-invitation-title">
        <div className="syncplay-invitation-art" aria-hidden="true"><Music size={25} /></div>
        <span className="settings-kicker">PRIVATE LISTENING INVITATION</span>
        <h2 id="syncplay-invitation-title">{inviterName} invited you to SyncPlay</h2>
        <p>Accept to share a queue. Acceptance will not start audio; Apple Music plays locally on each device while synchronized playback remains disabled pending Apple clarification.</p>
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
