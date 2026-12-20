import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, Clock3, Pause, Play, RefreshCw, Square, Target } from 'lucide-react';
import toast from 'react-hot-toast';
import { useAuthenticatedApp } from '../context/AuthenticatedAppContext';
import { useStudySession } from '../context/StudyContext';
import { api } from '../services/api';

function formatDuration(seconds) {
  const totalMinutes = Math.floor(Math.max(0, seconds) / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return hours ? `${hours}h ${minutes}m` : `${minutes}m`;
}

function useDisplayedSeconds(session) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (session?.status !== 'active') return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [session?._id, session?.status]);

  if (!session) return 0;
  const confirmed = session.durationSeconds ?? 0;
  if (session.status !== 'active' || !session.lastHeartbeatAt) return confirmed;
  const pendingSeconds = Math.min(90, Math.max(0, Math.floor(
    (now - new Date(session.lastHeartbeatAt).getTime()) / 1000
  )));
  return confirmed + pendingSeconds;
}

export default function StudyDashboard({ groupId = null }) {
  const { dashboard: personal, loading: personalLoading, error: personalError, refresh, startSession, pauseSession, resumeSession, stopSession, updateProfile } = useStudySession();
  const { socket } = useAuthenticatedApp();
  const [groupDashboard, setGroupDashboard] = useState(null);
  const [groupLoading, setGroupLoading] = useState(Boolean(groupId));
  const [groupError, setGroupError] = useState('');
  const [topic, setTopic] = useState('');
  const [goalMinutes, setGoalMinutes] = useState(240);
  const [timeZone, setTimeZone] = useState('UTC');
  const [activityVisibility, setActivityVisibility] = useState('group_members');
  const [savingProfile, setSavingProfile] = useState(false);
  const [showProfileSettings, setShowProfileSettings] = useState(false);
  const [busy, setBusy] = useState(false);
  const groupRequestVersion = useRef(0);
  const personalCurrentSession = personal?.currentSession ?? null;
  const currentSession = groupId
    ? personalCurrentSession?.groupId === groupId ? personalCurrentSession : null
    : personalCurrentSession;
  const hasBlockingSession = Boolean(
    groupId
    && personalCurrentSession?.status === 'active'
    && personalCurrentSession.groupId !== groupId
  );
  const currentSeconds = useDisplayedSeconds(currentSession);

  const refreshGroupDashboard = useCallback(async () => {
    if (!groupId) return null;
    const version = ++groupRequestVersion.current;
    setGroupError('');
    try {
      const current = await api.get(`/groups/${groupId}/study`);
      if (version !== groupRequestVersion.current) return current;
      setGroupDashboard(current);
      setGroupLoading(false);
      return current;
    } catch (error) {
      if (version === groupRequestVersion.current) {
        setGroupError(error.message);
        setGroupLoading(false);
      }
      throw error;
    }
  }, [groupId]);

  useEffect(() => {
    if (!groupId) return undefined;
    groupRequestVersion.current += 1;
    setGroupDashboard(null);
    setGroupLoading(true);
    refreshGroupDashboard().catch(() => {
      // The request-specific error is rendered by refreshGroupDashboard.
    });
    const timer = setInterval(() => {
      refreshGroupDashboard().catch((error) => toast.error(`Group study data could not refresh: ${error.message}`));
    }, 60_000);
    return () => {
      groupRequestVersion.current += 1;
      clearInterval(timer);
    };
  }, [groupId, refreshGroupDashboard]);

  useEffect(() => {
    if (!socket || !groupId) return undefined;
    const onStudyActivity = (event) => {
      if (String(event.groupId) === groupId) {
        refreshGroupDashboard().catch((error) => toast.error(error.message));
      }
    };
    socket.on('group_study_activity_updated', onStudyActivity);
    socket.on('group_settings_updated', onStudyActivity);
    socket.on('group_member_removed', onStudyActivity);
    socket.on('group_member_left', onStudyActivity);
    return () => {
      socket.off('group_study_activity_updated', onStudyActivity);
      socket.off('group_settings_updated', onStudyActivity);
      socket.off('group_member_removed', onStudyActivity);
      socket.off('group_member_left', onStudyActivity);
    };
  }, [groupId, refreshGroupDashboard, socket]);

  useEffect(() => {
    if (!personal?.profile) return;
    setGoalMinutes(personal.profile.dailyGoalMinutes);
    setTimeZone(personal.profile.timeZone);
    setActivityVisibility(personal.profile.activityVisibility);
  }, [personal?.profile]);

  const timeZoneFromDevice = useMemo(() => {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
  }, []);

  async function beginSession() {
    setBusy(true);
    try {
      await startSession({ groupId, topic });
      setTopic('');
      toast.success(groupId ? 'Group study session started' : 'Study session started');
    } catch (error) {
      toast.error(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function runSessionAction(action) {
    if (!currentSession) return;
    setBusy(true);
    try {
      if (action === 'pause') await pauseSession(currentSession._id);
      if (action === 'resume') await resumeSession(currentSession._id);
      if (action === 'stop') await stopSession(currentSession._id);
      if (action === 'stop') toast.success('Study session saved');
    } catch (error) {
      toast.error(error.message);
    } finally {
      setBusy(false);
    }
  }

  async function saveProfile(event) {
    event.preventDefault();
    setSavingProfile(true);
    try {
      await updateProfile({
        dailyGoalMinutes: Number(goalMinutes),
        timeZone,
        activityVisibility
      });
      toast.success('Study preferences saved');
      setShowProfileSettings(false);
    } catch (error) {
      toast.error(error.message);
    } finally {
      setSavingProfile(false);
    }
  }

  const groupGoalSeconds = (groupDashboard?.weeklyGoalMinutes ?? 0) * 60;
  const groupGoalProgress = groupGoalSeconds
    ? Math.min(100, Math.round((groupDashboard?.totals?.weekSeconds ?? 0) / groupGoalSeconds * 100))
    : 0;
  const dailyGoalSeconds = (personal?.profile?.dailyGoalMinutes ?? 240) * 60;
  const personalGoalProgress = dailyGoalSeconds
    ? Math.min(100, Math.round((personal?.totals?.todaySeconds ?? 0) / dailyGoalSeconds * 100))
    : 0;
  const personalLoadingState = personalLoading && !personal;

  return (
    <section className={`study-dashboard${groupId ? ' is-group-study' : ''}`} aria-labelledby={groupId ? 'group-study-title' : 'personal-study-title'}>
      <header className="study-dashboard-header">
        <div className="study-dashboard-title">
          <span className="directory-empty-icon"><BookOpen size={20} aria-hidden="true" /></span>
          <div>
            <span className="settings-kicker">{groupId ? 'STUDY TOGETHER' : 'YOUR PROGRESS'}</span>
            <h2 id={groupId ? 'group-study-title' : 'personal-study-title'}>{groupId ? 'Group study' : 'Study dashboard'}</h2>
          </div>
        </div>
        {!groupId && (
          <button type="button" className="study-settings-button" onClick={() => setShowProfileSettings((open) => !open)}>
            <Target size={16} aria-hidden="true" />Study goals & privacy
          </button>
        )}
      </header>

      {groupId ? (
        groupLoading && !groupDashboard ? (
          <p className="study-state" role="status"><span className="spinner small" />Loading group progress…</p>
        ) : groupError && !groupDashboard ? (
          <div className="study-state study-error" role="alert">
            <p>{groupError}</p>
            <button type="button" className="settings-secondary-button" onClick={() => refreshGroupDashboard().catch((error) => toast.error(error.message))}>
              <RefreshCw size={15} aria-hidden="true" />Try again
            </button>
          </div>
        ) : groupDashboard?.visibility === 'hidden' ? (
          <p className="study-state">{groupDashboard.message}</p>
        ) : (
          <>
            <div className="study-summary-grid">
              <article><span>This week</span><strong>{formatDuration(groupDashboard?.totals?.weekSeconds ?? 0)}</strong></article>
              <article><span>Today · member local time</span><strong>{formatDuration(groupDashboard?.totals?.todaySeconds ?? 0)}</strong></article>
              <article><span>Month</span><strong>{formatDuration(groupDashboard?.totals?.monthSeconds ?? 0)}</strong></article>
            </div>
            <div className="study-goal-progress">
              <div><strong>Shared weekly goal</strong><span>{groupGoalProgress}% · {formatDuration(groupGoalSeconds)}</span></div>
              <progress max="100" value={groupGoalProgress} aria-label={`Shared weekly study goal ${groupGoalProgress}% complete`} />
            </div>
            <div className="study-member-progress">
              <h3>Group activity <small>{groupDashboard?.visibleMemberCount ?? 0} of {groupDashboard?.memberCount ?? 0} members share activity</small></h3>
              {(groupDashboard?.members ?? []).map((member) => (
                <article key={member.userId}>
                  <span className={`study-presence-dot${member.isStudying ? ' is-active' : ''}`} aria-hidden="true" />
                  <strong>{member.displayName}</strong>
                  <span>{member.isStudying ? `Studying${member.topic ? ` · ${member.topic}` : ''}` : formatDuration(member.todaySeconds)}</span>
                </article>
              ))}
              {groupDashboard?.visibleMemberCount === 0 && <p className="study-muted">Group members have chosen not to share study activity.</p>}
            </div>
          </>
        )
      ) : personalLoadingState ? (
        <p className="study-state" role="status"><span className="spinner small" />Loading your study totals…</p>
      ) : personalError && !personal ? (
        <div className="study-state study-error" role="alert">
          <p>{personalError}</p>
          <button type="button" className="settings-secondary-button" onClick={() => refresh().catch((error) => toast.error(error.message))}>
            <RefreshCw size={15} aria-hidden="true" />Try again
          </button>
        </div>
      ) : (
        <>
          <div className="study-summary-grid">
            <article><span>Today</span><strong>{formatDuration(personal?.totals?.todaySeconds ?? 0)}</strong></article>
            <article><span>This week</span><strong>{formatDuration(personal?.totals?.weekSeconds ?? 0)}</strong></article>
            <article><span>This month</span><strong>{formatDuration(personal?.totals?.monthSeconds ?? 0)}</strong></article>
          </div>
          <div className="study-goal-progress">
            <div><strong>Daily goal</strong><span>{personalGoalProgress}% · {formatDuration(dailyGoalSeconds)}</span></div>
            <progress max="100" value={personalGoalProgress} aria-label={`Daily study goal ${personalGoalProgress}% complete`} />
          </div>
        </>
      )}

      {showProfileSettings && !groupId && (
        <form className="study-preferences-form" onSubmit={saveProfile}>
          <label>
            Daily study goal (minutes)
            <input type="number" min="15" max="1440" step="15" value={goalMinutes} onChange={(event) => setGoalMinutes(event.target.value)} />
          </label>
          <label>
            IANA time zone
            <input type="text" maxLength="80" value={timeZone} onChange={(event) => setTimeZone(event.target.value)} />
          </label>
          <button type="button" className="settings-secondary-button" onClick={() => setTimeZone(timeZoneFromDevice)}>
            Use device time zone ({timeZoneFromDevice})
          </button>
          <label>
            Study activity privacy
            <select value={activityVisibility} onChange={(event) => setActivityVisibility(event.target.value)}>
              <option value="group_members">Share with group members</option>
              <option value="private">Keep my activity private</option>
            </select>
          </label>
          <div className="study-preferences-actions">
            <button type="button" className="settings-secondary-button" onClick={() => setShowProfileSettings(false)}>Cancel</button>
            <button type="submit" className="settings-primary-button" disabled={savingProfile}>
              {savingProfile ? 'Saving…' : 'Save preferences'}
            </button>
          </div>
        </form>
      )}

      <div className="study-session-controls">
        {currentSession && (
          <div className="study-current-session">
            <Clock3 size={16} aria-hidden="true" />
            <div>
              <strong>{currentSession.topic || (currentSession.groupId ? 'Group study session' : 'Personal study session')}</strong>
              <span>{currentSession.status === 'active' ? 'In progress' : 'Paused'} · {formatDuration(currentSeconds)}</span>
            </div>
          </div>
        )}
        {currentSession?.status === 'active' ? (
          <div className="study-action-buttons">
            <button type="button" className="settings-secondary-button" onClick={() => runSessionAction('pause')} disabled={busy}>
              <Pause size={15} aria-hidden="true" />Pause
            </button>
            <button type="button" className="study-stop-button" onClick={() => runSessionAction('stop')} disabled={busy}>
              <Square size={14} aria-hidden="true" />Finish
            </button>
          </div>
        ) : currentSession?.status === 'paused' && (!groupId || currentSession.groupId === groupId) ? (
          <div className="study-action-buttons">
            <button type="button" className="settings-primary-button" onClick={() => runSessionAction('resume')} disabled={busy}>
              <Play size={15} aria-hidden="true" />Resume
            </button>
            <button type="button" className="study-stop-button" onClick={() => runSessionAction('stop')} disabled={busy}>
              <Square size={14} aria-hidden="true" />Finish
            </button>
          </div>
        ) : (
          <form className="study-start-form" onSubmit={(event) => { event.preventDefault(); beginSession(); }}>
            <input
              maxLength={120}
              value={topic}
              onChange={(event) => setTopic(event.target.value)}
              placeholder="What are you studying? (optional)"
              aria-label="Study session topic"
            />
            <button type="submit" className="settings-primary-button" disabled={busy || hasBlockingSession}>
              <Play size={15} aria-hidden="true" />Start focus session
            </button>
          </form>
        )}
      </div>
    </section>
  );
}
