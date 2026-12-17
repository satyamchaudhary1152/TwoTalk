import { MessageCircleHeart } from 'lucide-react';

export default function ConversationListPage() {
  return (
    <section className="empty-chat-state" aria-label="No conversation selected">
      <div className="empty-chat-card">
        <span className="empty-chat-mark"><MessageCircleHeart size={30} /></span>
        <h1>Keep the conversation going</h1>
        <p>Choose a conversation from the list, or start a new one to say hello.</p>
      </div>
    </section>
  );
}
