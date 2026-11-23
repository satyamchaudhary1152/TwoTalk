import { useState } from 'react';
import { ArrowRight, Eye, EyeOff, Heart, LockKeyhole, MessageCircleHeart } from 'lucide-react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { normalizePhoneNumber, validateRegistration } from '../utils/registrationValidation';

const fieldLabels = {
  phoneNumber: 'Phone number',
  username: 'Username',
  password: 'Password',
  confirmPassword: 'Confirm password'
};

export default function RegisterPage() {
  const { user, register } = useAuth();
  const navigate = useNavigate();
  const [phoneNumber, setPhoneNumber] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [error, setError] = useState('');

  if (user) return <Navigate to="/" replace />;

  async function handleSubmit(event) {
    event.preventDefault();
    const errors = validateRegistration({ phoneNumber, username, password, confirmPassword });
    setFieldErrors(errors);
    setError('');
    if (Object.keys(errors).length) return;

    setSubmitting(true);
    try {
      await register({
        phoneNumber: normalizePhoneNumber(phoneNumber),
        username: username.trim(),
        password,
        confirmPassword
      });
      navigate('/', { replace: true });
    } catch (requestError) {
      if (Array.isArray(requestError.details)) {
        const nextErrors = {};
        for (const issue of requestError.details) {
          if (issue.field in fieldLabels) nextErrors[issue.field] = issue.message;
        }
        setFieldErrors(nextErrors);
      }
      setError(requestError.message);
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

        <div className="login-form-panel register-form-panel">
          <div className="mobile-brand"><span className="brand-mark"><MessageCircleHeart size={19} /></span> TwoTalk</div>
          <div className="form-heading">
            <span className="eyebrow">JOIN TWOTALK</span>
            <h2>Your account<span>.</span></h2>
            <p>Start with a username, phone number and a strong password.</p>
          </div>
          <form onSubmit={handleSubmit} className="login-form" noValidate>
            <label htmlFor="phoneNumber">Phone number</label>
            <input
              id="phoneNumber"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              value={phoneNumber}
              onChange={(event) => setPhoneNumber(event.target.value)}
              placeholder="+1 415 555 2671"
              aria-invalid={Boolean(fieldErrors.phoneNumber)}
              aria-describedby={fieldErrors.phoneNumber ? 'phoneNumber-error' : undefined}
              required
            />
            {fieldErrors.phoneNumber && <small className="field-error" id="phoneNumber-error">{fieldErrors.phoneNumber}</small>}

            <label htmlFor="username">Username</label>
            <input
              id="username"
              autoComplete="username"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              placeholder="Choose a unique username"
              maxLength={30}
              aria-invalid={Boolean(fieldErrors.username)}
              aria-describedby={fieldErrors.username ? 'username-error' : undefined}
              required
            />
            {fieldErrors.username && <small className="field-error" id="username-error">{fieldErrors.username}</small>}

            <label htmlFor="password">Password</label>
            <div className="password-field">
              <input
                id="password"
                autoComplete="new-password"
                type={visible ? 'text' : 'password'}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="At least 12 characters"
                maxLength={200}
                aria-invalid={Boolean(fieldErrors.password)}
                aria-describedby={fieldErrors.password ? 'password-error' : undefined}
                required
              />
              <button type="button" aria-label={visible ? 'Hide password' : 'Show password'} onClick={() => setVisible((value) => !value)}>{visible ? <EyeOff size={17} /> : <Eye size={17} />}</button>
            </div>
            {fieldErrors.password && <small className="field-error" id="password-error">{fieldErrors.password}</small>}

            <label htmlFor="confirmPassword">Confirm password</label>
            <div className="password-field">
              <input
                id="confirmPassword"
                autoComplete="new-password"
                type={visible ? 'text' : 'password'}
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                placeholder="Enter your password again"
                maxLength={200}
                aria-invalid={Boolean(fieldErrors.confirmPassword)}
                aria-describedby={fieldErrors.confirmPassword ? 'confirmPassword-error' : undefined}
                required
              />
              <button type="button" aria-label={visible ? 'Hide password' : 'Show password'} onClick={() => setVisible((value) => !value)}>{visible ? <EyeOff size={17} /> : <Eye size={17} />}</button>
            </div>
            {fieldErrors.confirmPassword && <small className="field-error" id="confirmPassword-error">{fieldErrors.confirmPassword}</small>}

            <p className="phone-privacy-note">Your phone number is kept private. It is not shown on your profile.</p>
            {error && <p className="form-alert" role="alert">{error}</p>}
            <button className="button login-button" disabled={submitting}>
              {submitting ? 'Creating your account…' : <>Create account <ArrowRight size={17} /></>}
            </button>
          </form>
          <div className="auth-switch">Already have an account? <Link to="/login">Sign in</Link></div>
        </div>
      </section>
      <p className="login-copyright">A little more personal. <span>© TwoTalk</span></p>
    </main>
  );
}
