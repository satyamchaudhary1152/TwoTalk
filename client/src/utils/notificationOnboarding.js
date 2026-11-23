export function getNotificationOnboardingAction({
  supported,
  configured,
  permission,
  subscribed,
  dismissed,
  optedOut
}) {
  if (!supported || !configured || optedOut) return 'hidden';
  if (permission === 'granted') return subscribed ? 'hidden' : 'register';
  if (permission === 'denied') return dismissed ? 'hidden' : 'guidance';
  return subscribed || dismissed ? 'hidden' : 'prompt';
}
