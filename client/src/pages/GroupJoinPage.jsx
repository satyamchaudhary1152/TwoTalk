import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { CheckCircle2, UsersRound } from 'lucide-react';
import { api } from '../services/api';

export default function GroupJoinPage() {
  const { token } = useParams();
  const navigate = useNavigate();
  const [error, setError] = useState('');
  const [joining, setJoining] = useState(true);

  useEffect(() => {
    let active = true;
    api.post(`/groups/join/${encodeURIComponent(token)}`, {})
      .then(({ group }) => {
        if (active) navigate(`/groups/${group._id}`, { replace: true });
      })
      .catch((joinError) => {
        if (active) setError(joinError.message);
      })
      .finally(() => {
        if (active) setJoining(false);
      });
    return () => { active = false; };
  }, [navigate, token]);

  return (
    <section className="directory-page group-join-page" aria-labelledby="group-join-title">
      <div className="directory-panel directory-empty">
        <span className="directory-empty-icon">
          {error ? <UsersRound size={22} aria-hidden="true" /> : <CheckCircle2 size={22} aria-hidden="true" />}
        </span>
        <h1 id="group-join-title">{joining ? 'Joining group…' : error ? 'Could not join this group' : 'You’re in'}</h1>
        <p role={error ? 'alert' : 'status'}>
          {joining ? 'We’re checking the invitation and adding you to the group.' : error || 'Opening your group…'}
        </p>
        {!joining && error && <Link className="settings-secondary-button" to="/groups">Back to Groups</Link>}
      </div>
    </section>
  );
}
