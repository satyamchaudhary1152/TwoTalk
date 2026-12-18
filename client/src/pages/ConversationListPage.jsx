import { Heart, LockKeyhole, MessageCircleHeart, Sparkles } from 'lucide-react';

export default function ConversationListPage() {
  return (
    <section className="conversation-welcome" aria-label="TwoTalk home">
      <div className="welcome-panel">
        <div className="welcome-panel-top">
          <span className="welcome-eyebrow"><Sparkles size={15} /> A LITTLE MORE PERSONAL</span>
          <span className="welcome-mark"><MessageCircleHeart size={20} /></span>
        </div>
        <div className="welcome-content">
          <div className="welcome-copy">
            <span className="settings-kicker">TWOTALK · YOUR SPACE</span>
            <h1>Make room for the conversations that matter.</h1>
            <p>Choose a conversation from your private connections, or start a new one when someone comes to mind.</p>
            <div className="welcome-principles">
              <span><LockKeyhole size={16} /> Private conversations</span>
              <span><Heart size={16} /> Made for real connection</span>
            </div>
          </div>
          <div className="welcome-art" aria-hidden="true">
            <span className="welcome-orbit welcome-orbit-one" />
            <span className="welcome-orbit welcome-orbit-two" />
            <span className="welcome-spark welcome-spark-one">✦</span>
            <span className="welcome-spark welcome-spark-two">✧</span>
            <div className="welcome-art-card">
              <span className="welcome-art-icon"><MessageCircleHeart size={34} /></span>
              <span className="welcome-art-line welcome-art-line-long" />
              <span className="welcome-art-line" />
            </div>
          </div>
        </div>
        <div className="welcome-panel-footer">
          <span>YOUR CONVERSATION, YOURS ALONE</span>
          <span>Start with a hello. Stay for the little moments.</span>
        </div>
      </div>
    </section>
  );
}
