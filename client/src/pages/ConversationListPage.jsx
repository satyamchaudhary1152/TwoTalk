import { MessageCircle } from 'lucide-react';

export default function ConversationListPage() {
  return (
    <section className="chats-home-empty" aria-label="Chats workspace">
      <div className="chats-home-prompt">
        <span className="chats-home-icon"><MessageCircle size={23} aria-hidden="true" /></span>
        <h1>Chats</h1>
        <p>Select a conversation from your chat list to start messaging.</p>
      </div>
    </section>
  );
}
