import { useState } from 'react';
import { ArrowRight, Eye, EyeOff, Heart, LockKeyhole, MessageCircleHeart } from 'lucide-react';
import { Navigate, useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { useAuth } from '../context/AuthContext';

export default function LoginPage() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  if (user) return <Navigate to="/" replace />;

  async function handleSubmit(event) {
    event.preventDefault();
    setSubmitting(true);
    try {
      await login(username.trim(), password);
      navigate('/', { replace: true });
    } catch (error) {
      toast.error(error.message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="login-page">
      <div className="login-orbit orbit-one" /><div className="login-orbit orbit-two" />
      <section className="login-shell">
        <div className="login-story">
          <div className="brand-lockup"><span className="brand-mark"><MessageCircleHeart size={21} /></span><span>TwoTalk</span></div>
          <div className="story-content">
            <span className="eyebrow"><span className="tiny-heart"><Heart size={12} fill="currentColor" /></span> YOUR LITTLE CORNER OF THE INTERNET</span>
            <h1>Some things<br />are just <em>between</em><br />the two of you.</h1>
            <p>A private space for your favorite person. No feeds, no noise — just your conversation.</p>
            <div className="privacy-note"><LockKeyhole size={15} /><span>Private by design. Only two invited accounts.</span></div>
          </div>
          <span className="story-footer">MADE FOR YOUR MOMENTS <span>✦</span></span>
        </div>

        <div className="login-form-panel">
          <div className="mobile-brand"><span className="brand-mark"><MessageCircleHeart size={19} /></span> TwoTalk</div>
          <div className="form-heading">
            <span className="eyebrow">WELCOME BACK</span>
            <h2>Come on in<span>.</span></h2>
            <p>Sign in to pick up where you left off.</p>
          </div>
          <form onSubmit={handleSubmit} className="login-form">
            <label htmlFor="username">Username or email</label>
            <input id="username" autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} placeholder="Your username or email" required />
            <label htmlFor="password">Password</label>
            <div className="password-field">
              <input id="password" autoComplete="current-password" type={visible ? 'text' : 'password'} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Your password" required />
              <button type="button" aria-label={visible ? 'Hide password' : 'Show password'} onClick={() => setVisible((value) => !value)}>{visible ? <EyeOff size={17} /> : <Eye size={17} />}</button>
            </div>
            <button className="button login-button" disabled={submitting || !username.trim() || !password}>
              {submitting ? 'Signing you in…' : <>Sign in <ArrowRight size={17} /></>}
            </button>
          </form>
          <div className="login-bottom"><span>INVITE-ONLY SPACE</span><span className="login-heart">♡</span></div>
        </div>
      </section>
      <p className="login-copyright">A little more personal. <span>© TwoTalk</span></p>
    </main>
  );
}
