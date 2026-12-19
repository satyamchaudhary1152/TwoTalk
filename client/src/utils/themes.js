export const THEMES = [
  { id: 'midnight', name: 'Midnight', description: 'A quiet violet night', color: '#111716' },
  { id: 'lavender', name: 'Lavender', description: 'A soft lilac glow', color: '#191720' },
  { id: 'rose', name: 'Rose', description: 'Warm berry tones', color: '#1d171a' },
  { id: 'daylight', name: 'Daylight', description: 'Light and airy', color: '#f3f5f4' }
];

export function getSavedTheme() {
  const savedTheme = localStorage.getItem('twotalk-theme');
  if (savedTheme === 'dark') return 'midnight';
  if (savedTheme === 'light') return 'daylight';
  return THEMES.some(({ id }) => id === savedTheme) ? savedTheme : 'daylight';
}
