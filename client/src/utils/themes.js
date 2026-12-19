export const THEMES = [
  { id: 'midnight', name: 'Midnight', description: 'A quiet violet night', color: '#131b29' },
  { id: 'lavender', name: 'Lavender', description: 'A soft lilac glow', color: '#1b1925' },
  { id: 'rose', name: 'Rose', description: 'Warm berry tones', color: '#20181f' },
  { id: 'daylight', name: 'Daylight', description: 'Light and airy', color: '#eef4fa' }
];

export function getSavedTheme() {
  const savedTheme = localStorage.getItem('twotalk-theme');
  if (savedTheme === 'dark') return 'midnight';
  if (savedTheme === 'light') return 'daylight';
  return THEMES.some(({ id }) => id === savedTheme) ? savedTheme : 'daylight';
}
