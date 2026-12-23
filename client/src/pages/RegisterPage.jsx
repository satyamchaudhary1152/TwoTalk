import { useState } from 'react';
import { ArrowRight, Eye, EyeOff, Globe2, LockKeyhole, MessageCircleHeart, Phone, UserRound } from 'lucide-react';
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
    <main className="login-page register-page">
      <div className="login-orbit orbit-one" />
      <div className="login-orbit orbit-two" />
      <section className="register-card">
        <div className="register-story">
          <div className="register-brand">
            <span className="brand-mark"><MessageCircleHeart size={21} /></span>
            <span>TwoTalk</span>
          </div>
          <div className="form-heading register-heading">
            <span className="eyebrow">JOIN TWOTALK</span>
            <h1>Create your account</h1>
            <p>Make a little more room for the people who matter.</p>
          </div>
          <div className="story-graphic register-graphic" aria-hidden="true">
            <Globe2 size={118} strokeWidth={1} />
            <span /><span /><span />
          </div>
          <span className="register-story-footer">PRIVATE. PERSONAL. YOURS.</span>
        </div>
        <div className="register-panel">
          <nav className="auth-tabs" aria-label="Authentication options">
            <Link to="/login">Login</Link>
            <Link className="active" to="/register" aria-current="page">Sign Up</Link>
          </nav>
          <form onSubmit={handleSubmit} className="login-form register-form" noValidate>
          <label htmlFor="phoneNumber">Phone number</label>
          <div className="register-input-wrap">
            <Phone size={18} aria-hidden="true" />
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
          </div>
          {fieldErrors.phoneNumber && <small className="field-error" id="phoneNumber-error">{fieldErrors.phoneNumber}</small>}

          <label htmlFor="username">Username</label>
          <div className="register-input-wrap">
            <UserRound size={18} aria-hidden="true" />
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
          </div>
          {fieldErrors.username && <small className="field-error" id="username-error">{fieldErrors.username}</small>}

          <label htmlFor="password">Password</label>
          <div className="register-input-wrap password-field">
            <LockKeyhole size={18} aria-hidden="true" />
            <input
              id="password"
              autoComplete="new-password"
              type={visible ? 'text' : 'password'}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="At least 12 characters"
              maxLength={200}
              aria-invalid={Boolean(fieldErrors.password)}
              aria-describedby={fieldErrors.password ? 'password-requirement password-error' : 'password-requirement'}
              required
            />
            <button
              type="button"
              aria-label={visible ? 'Hide password' : 'Show password'}
              onClick={() => setVisible((value) => !value)}
            >
              {visible ? <EyeOff size={17} /> : <Eye size={17} />}
            </button>
          </div>
          <small className="register-password-hint" id="password-requirement">Use at least 12 characters.</small>
          {fieldErrors.password && <small className="field-error" id="password-error">{fieldErrors.password}</small>}

          <label htmlFor="confirmPassword">Confirm password</label>
          <div className="register-input-wrap password-field">
            <LockKeyhole size={18} aria-hidden="true" />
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
            <button
              type="button"
              aria-label={visible ? 'Hide password' : 'Show password'}
              onClick={() => setVisible((value) => !value)}
            >
              {visible ? <EyeOff size={17} /> : <Eye size={17} />}
            </button>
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
