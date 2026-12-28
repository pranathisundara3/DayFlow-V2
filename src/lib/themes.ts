export interface ColorTheme {
  id: string;
  label: string;
  /** [primary, secondary] colours used for the half-and-half swatch. */
  swatch: [string, string];
}

// `default-green` is the base :root palette and has no CSS class.
export const COLOR_THEMES: ColorTheme[] = [
  { id: 'default-green', label: 'Mint', swatch: ['#00df82', '#0b4a36'] },
  { id: 'berry', label: 'Berry', swatch: ['#e6199a', '#6b0f4a'] },
  { id: 'marigold', label: 'Marigold', swatch: ['#f7b500', '#161616'] },
  { id: 'lagoon', label: 'Lagoon', swatch: ['#1cb5c4', '#0c4a55'] },
  { id: 'forest', label: 'Forest', swatch: ['#3a9a4f', '#12401e'] },
  { id: 'cobalt', label: 'Cobalt', swatch: ['#1f4fe0', '#0f2a7a'] },
  { id: 'blush', label: 'Blush', swatch: ['#f4b8c8', '#f3e3c0'] },
  { id: 'indigo', label: 'Soft Indigo', swatch: ['#6366f1', '#a78bfa'] },
  { id: 'charcoal-yellow', label: 'Charcoal', swatch: ['#ffc400', '#1a1a1a'] },
];

const STORAGE_KEY = 'dayflow-color-theme';
const THEME_CLASSES = COLOR_THEMES.filter((t) => t.id !== 'default-green').map((t) => `theme-${t.id}`);

export function applyColorTheme(id: string | undefined | null) {
  const theme = COLOR_THEMES.some((t) => t.id === id) ? (id as string) : 'default-green';
  const root = document.documentElement;
  root.classList.remove(...THEME_CLASSES);
  if (theme !== 'default-green') root.classList.add(`theme-${theme}`);
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    // Storage can be blocked; the theme still applies for this session.
  }
  return theme;
}

export const THEME_STORAGE_KEY = STORAGE_KEY;
