import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const source = await readFile(new URL('../src/components/AuthenticatedApp.jsx', import.meta.url), 'utf8');

test('socket lifecycle stays stable while route-scoped navigation changes', () => {
  const socketEffect = source.match(/useEffect\(\(\) => \{\s*let deviceId = null;([\s\S]*?)\n  \}, \[([^\]]*)\]\);/);

  assert.ok(socketEffect, 'Socket connection effect should be identifiable');
  assert.match(source, /const navigateRef = useRef\(navigate\);\s*[\s\S]*?navigateRef\.current = navigate;/);
  assert.match(socketEffect[1], /navigateRef\.current\('\//);
  assert.doesNotMatch(socketEffect[2], /\bnavigate\b/);
});
