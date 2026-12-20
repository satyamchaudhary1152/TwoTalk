import { UsersRound } from 'lucide-react';

export default function GroupsPage() {
  return (
    <section className="directory-page groups-page" aria-labelledby="groups-title">
      <header className="directory-header">
        <span className="eyebrow">SHARED CONVERSATIONS</span>
        <h1 id="groups-title">Groups</h1>
        <p>A dedicated place for group conversations in TwoTalk.</p>
      </header>

      <section className="directory-panel directory-empty" aria-labelledby="groups-empty-title">
        <span className="directory-empty-icon"><UsersRound size={22} aria-hidden="true" /></span>
        <h3 id="groups-empty-title">Groups are not available yet</h3>
        <p>Group conversations are planned for a future update. Your private chats are ready in Chats.</p>
      </section>
    </section>
  );
}
