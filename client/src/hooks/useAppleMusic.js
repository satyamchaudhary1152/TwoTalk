import { useCallback, useEffect, useState } from 'react';
import { musicProviderAdapter } from '../utils/musicProviderAdapter';

export default function useAppleMusic() {
  const [state, setState] = useState(() => musicProviderAdapter.getPlaybackState());
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    const update = () => setState(musicProviderAdapter.getPlaybackState());
    const unsubscribe = musicProviderAdapter.subscribe(update);
    const intervalId = setInterval(update, 500);
    update();
    return () => {
      unsubscribe();
      clearInterval(intervalId);
    };
  }, []);

  const connect = useCallback(async () => {
    const nextState = await musicProviderAdapter.authorize();
    setState(nextState);
    return nextState;
  }, []);

  const disconnect = useCallback(async () => {
    await musicProviderAdapter.unauthorize();
    setSearchResults([]);
    setState(musicProviderAdapter.getPlaybackState());
  }, []);

  const search = useCallback(async (query) => {
    setSearching(true);
    try {
      const results = await musicProviderAdapter.search(query);
      setSearchResults(results);
      return results;
    } finally {
      setSearching(false);
    }
  }, []);

  const playTrack = useCallback((track, queue) => musicProviderAdapter.playTrack(track, queue), []);
  const play = useCallback(() => musicProviderAdapter.play(), []);
  const pause = useCallback(() => musicProviderAdapter.pause(), []);
  const seek = useCallback((positionMs) => musicProviderAdapter.seek(positionMs), []);
  const previous = useCallback(() => musicProviderAdapter.skip(-1), []);
  const next = useCallback(() => musicProviderAdapter.skip(1), []);
  const setLocalQueue = useCallback((queue) => musicProviderAdapter.setLocalQueue(queue), []);

  return {
    ...state,
    searchResults,
    searching,
    connect,
    disconnect,
    search,
    playTrack,
    play,
    pause,
    seek,
    previous,
    next,
    setLocalQueue
  };
}
