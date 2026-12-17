export const THEMES = [
  { id: 'midnight', name: 'Midnight', description: 'A quiet violet night', color: '#191824' },
  { id: 'lavender', name: 'Lavender', description: 'A soft lilac glow', color: '#211b2d' },
  { id: 'rose', name: 'Rose', description: 'Warm berry tones', color: '#241b26' },
  { id: 'daylight', name: 'Daylight', description: 'Light and airy', color: '#ffffff' }
];

export function getSavedTheme() {
  const savedTheme = localStorage.getItem('twotalk-theme');
  if (savedTheme === 'dark') return 'midnight';
  if (savedTheme === 'light') return 'daylight';
  return THEMES.some(({ id }) => id === savedTheme) ? savedTheme : 'daylight';
}
