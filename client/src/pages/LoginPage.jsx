import { useState } from 'react';
import { ArrowRight, Eye, EyeOff, Heart, LockKeyhole, MessageCircleHeart } from 'lucide-react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

export default function LoginPage() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  if (user) return <Navigate to="/" replace />;

  async function handleSubmit(event) {
    event.preventDefault();
    setSubmitting(true);
    setError('');
    try {
      await login(identifier.trim(), password);
      navigate('/', { replace: true });
    } catch (error) {
      setError(error.message);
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
            <span className="eyebrow"><span className="tiny-heart"><Heart size={12} fill="currentColor" /></span> A QUIETER KIND OF CONNECTION</span>
            <h1>A private space<br />for your <em>people</em>.</h1>
            <p>No feeds, no noise — just the people you want to stay close to.</p>
            <div className="privacy-note"><LockKeyhole size={15} /><span>Your phone number stays private.</span></div>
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
            <label htmlFor="identifier">Username or phone number</label>
            <input id="identifier" autoComplete="username" value={identifier} onChange={(event) => setIdentifier(event.target.value)} placeholder="Username or +country code and number" required />
            <label htmlFor="password">Password</label>
            <div className="password-field">
              <input id="password" autoComplete="current-password" type={visible ? 'text' : 'password'} value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Your password" required />
              <button type="button" aria-label={visible ? 'Hide password' : 'Show password'} onClick={() => setVisible((value) => !value)}>{visible ? <EyeOff size={17} /> : <Eye size={17} />}</button>
            </div>
            {error && <p className="form-alert" role="alert">{error}</p>}
            <button className="button login-button" disabled={submitting || !identifier.trim() || !password}>
              {submitting ? 'Signing you in…' : <>Sign in <ArrowRight size={17} /></>}
            </button>
          </form>
          <div className="auth-switch">New to TwoTalk? <Link to="/register">Create an account</Link></div>
          <div className="login-bottom"><span>PRIVATE BY DESIGN</span><span className="login-heart">♡</span></div>
        </div>
      </section>
      <p className="login-copyright">A little more personal. <span>© TwoTalk</span></p>
    </main>
  );
}
