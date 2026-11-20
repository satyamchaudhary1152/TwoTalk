import { useEffect, useState } from 'react';
import { Download, X } from 'lucide-react';

export default function InstallPrompt() {
  const [prompt, setPrompt] = useState(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    const capture = (event) => {
      event.preventDefault();
      setPrompt(event);
    };
    window.addEventListener('beforeinstallprompt', capture);
    return () => window.removeEventListener('beforeinstallprompt', capture);
  }, []);

  if (!prompt || dismissed) return null;
  return (
    <div className="install-prompt">
      <span className="install-icon"><Download size={18} /></span>
      <span><strong>Keep TwoTalk close</strong><small>Install the app on this device</small></span>
      <button className="button button-small" onClick={async () => { await prompt.prompt(); setPrompt(null); }}>Install</button>
      <button className="icon-button quiet" aria-label="Dismiss install prompt" onClick={() => setDismissed(true)}><X size={17} /></button>
    </div>
  );
}
