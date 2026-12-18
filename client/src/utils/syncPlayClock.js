export function estimateSyncPlayPosition(snapshot, receivedAtMs, nowMs = Date.now(), serverOffsetMs = 0) {
  if (!snapshot?.playback || !Number.isFinite(snapshot.playback.positionMs)) return 0;
  const snapshotServerTime = Date.parse(snapshot.serverTime);
  const baseline = Number.isFinite(snapshotServerTime) ? snapshotServerTime : receivedAtMs;
  const elapsed = snapshot.playback.state === 'playing'
    ? Math.max(0, nowMs + serverOffsetMs - baseline)
    : 0;
  const durationMs = snapshot.queue?.[snapshot.currentTrackIndex]?.durationMs;
  return Math.min(durationMs ?? Number.MAX_SAFE_INTEGER, snapshot.playback.positionMs + elapsed);
}

export function calculateDriftCorrection(localPositionMs, authoritativePositionMs, playbackRateSupported = true) {
  const driftMs = localPositionMs - authoritativePositionMs;
  const magnitude = Math.abs(driftMs);
  if (magnitude < 180) return { driftMs, action: 'none', playbackRate: 1 };
  if (magnitude < 1200 && playbackRateSupported) {
    return {
      driftMs,
      action: 'rate',
      playbackRate: Math.max(0.96, Math.min(1.04, 1 - driftMs / 10_000))
    };
  }
  return { driftMs, action: 'seek', positionMs: authoritativePositionMs, playbackRate: 1 };
}

export async function applyProviderDriftCorrection(adapter, snapshot, receivedAtMs, nowMs = Date.now(), serverOffsetMs = 0) {
  if (!adapter?.capabilities?.playback || snapshot?.status !== 'active' || snapshot.playback?.state !== 'playing') {
    return { action: 'unavailable' };
  }
  const [localPositionMs, authoritativePositionMs] = await Promise.all([
    adapter.getPosition(),
    Promise.resolve(estimateSyncPlayPosition(snapshot, receivedAtMs, nowMs, serverOffsetMs))
  ]);
  const correction = calculateDriftCorrection(
    localPositionMs,
    authoritativePositionMs,
    Boolean(adapter.capabilities.playbackRateCorrection)
  );
  if (correction.action === 'seek') await adapter.seek(correction.positionMs);
  if (correction.action === 'rate') await adapter.setPlaybackRate(correction.playbackRate);
  return correction;
}

export async function synchronizeProviderPlayback(adapter, snapshot, nowMs = Date.now(), serverOffsetMs = 0) {
  if (!adapter?.capabilities?.playback || !snapshot?.providerPlaybackAvailable || snapshot.status !== 'active') {
    return { action: 'unavailable' };
  }
  const track = snapshot.queue?.[snapshot.currentTrackIndex];
  if (!track) return { action: 'no-track' };
  if (!await adapter.isAvailable(track)) {
    throw new Error('The selected track is unavailable for this participant.');
  }
  await adapter.prepare(track);
  const positionMs = estimateSyncPlayPosition(snapshot, nowMs, nowMs, serverOffsetMs);
  if (snapshot.playback.state === 'paused') {
    await adapter.seek(positionMs);
    await adapter.pause();
    return { action: 'paused', positionMs };
  }

  const serverStartAt = Date.parse(snapshot.playback.anchorAt);
  const clientStartAt = serverStartAt - serverOffsetMs;
  if (Number.isFinite(clientStartAt) && clientStartAt > nowMs) {
    await adapter.seek(positionMs);
    await adapter.playAt(track, clientStartAt);
    return { action: 'scheduled', startAt: clientStartAt };
  }
  await adapter.seek(positionMs);
  await adapter.play();
  const correction = await applyProviderDriftCorrection(adapter, snapshot, nowMs, nowMs, serverOffsetMs);
  return { action: 'playing', correction };
}
