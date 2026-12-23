import { useLayoutEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import LoginPage from './LoginPage';
import RegisterPage from './RegisterPage';

const TRANSITION_DURATION = 440;

function getView(pathname) {
  return pathname === '/register' ? 'register' : 'login';
}

function View({ view }) {
  return view === 'register' ? <RegisterPage /> : <LoginPage />;
}

export default function AuthPage() {
  const location = useLocation();
  const activeViewRef = useRef(getView(location.pathname));
  const transitionIdRef = useRef(0);
  const [transition, setTransition] = useState({
    active: activeViewRef.current,
    outgoing: null,
    direction: 'forward',
    isAnimating: false,
    id: 0
  });

  useLayoutEffect(() => {
    const nextView = getView(location.pathname);
    if (nextView === activeViewRef.current) return undefined;

    const previousView = activeViewRef.current;
    const direction = nextView === 'register' ? 'forward' : 'back';
    const transitionId = ++transitionIdRef.current;

    activeViewRef.current = nextView;
    setTransition({
      active: nextView,
      outgoing: previousView,
      direction,
      isAnimating: true,
      id: transitionId
    });

    const timeoutId = window.setTimeout(() => {
      setTransition((current) => (
        current.id === transitionId
          ? { ...current, outgoing: null, isAnimating: false }
          : current
      ));
    }, TRANSITION_DURATION);

    return () => window.clearTimeout(timeoutId);
  }, [location.pathname]);

  const directionClass = transition.direction === 'back'
    ? 'auth-direction-back'
    : 'auth-direction-forward';

  return (
    <div className="auth-transition-stage">
      {transition.outgoing && (
        <div
          key={`outgoing-${transition.id}-${transition.outgoing}`}
          className={`auth-view auth-view--outgoing ${directionClass}`}
          aria-hidden="true"
        >
          <View view={transition.outgoing} />
        </div>
      )}
      <div
        key={`active-${transition.id}-${transition.active}`}
        className={`auth-view ${transition.isAnimating ? 'auth-view--incoming' : 'auth-view--active'} ${directionClass}`}
      >
        <View view={transition.active} />
      </div>
    </div>
  );
}
