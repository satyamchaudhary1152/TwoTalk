import { useState } from 'react';
import { ArrowRight, Eye, EyeOff, Globe2, Heart, LockKeyhole, MessageCircleHeart, UserRound } from 'lucide-react';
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
            <span className="eyebrow"><span className="tiny-heart"><Heart size={12} fill="currentColor" /></span> YOUR PEOPLE, ONE TAP AWAY</span>
            <h1>Welcome back<br />to <em>TwoTalk</em>.</h1>
            <p>Pick up your conversations and keep the people who matter close.</p>
            <div className="privacy-note"><LockKeyhole size={15} /><span>Your phone number stays private.</span></div>
          </div>
          <div className="story-graphic" aria-hidden="true">
            <Globe2 size={118} strokeWidth={1} />
            <span /><span /><span />
          </div>
          <span className="story-footer">MADE FOR YOUR MOMENTS <span>✦</span></span>
        </div>

        <div className="login-form-panel">
          <div className="mobile-brand"><span className="brand-mark"><MessageCircleHeart size={19} /></span> TwoTalk</div>
          <div className="form-heading">
            <span className="eyebrow">WELCOME BACK</span>
            <h2>Sign in<span>.</span></h2>
            <p>Continue your conversations in a private, personal space.</p>
          </div>
          <nav className="auth-tabs" aria-label="Authentication options">
            <Link className="active" to="/login" aria-current="page">Login</Link>
            <Link to="/register">Sign Up</Link>
          </nav>
          <form onSubmit={handleSubmit} className="login-form">
            <label htmlFor="identifier">Username or phone number</label>
            <div className="auth-input-wrap">
              <UserRound size={18} aria-hidden="true" />
              <input id="identifier" autoComplete="username" value={identifier} onChange={(event) => setIdentifier(event.target.value)} placeholder="Username or +country code and number" required />
            </div>
            <label htmlFor="password">Password</label>
            <div className="auth-input-wrap password-field">
              <LockKeyhole size={18} aria-hidden="true" />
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
