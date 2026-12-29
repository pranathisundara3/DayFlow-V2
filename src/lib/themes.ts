export interface ColorTheme {
  id: string;
  label: string;
  /** [primary, secondary] colours used for the half-and-half swatch. */
  swatch: [string, string];
}

// `default-green` is the base :root palette and has no CSS class.
export const COLOR_THEMES: ColorTheme[] = [
  { id: 'default-green', label: 'Mint', swatch: ['#00df82', '#0b4a36'] },
  { id: 'blossom', label: 'Blossom', swatch: ['#f472b6', '#fde68a'] },
  { id: 'berry', label: 'Berry', swatch: ['#e6199a', '#6b0f4a'] },
  { id: 'marigold', label: 'Marigold', swatch: ['#f7b500', '#161616'] },
  { id: 'lagoon', label: 'Lagoon', swatch: ['#1cb5c4', '#0c4a55'] },
  { id: 'forest', label: 'Forest', swatch: ['#3a9a4f', '#12401e'] },
  { id: 'cobalt', label: 'Cobalt', swatch: ['#1f4fe0', '#0f2a7a'] },
  { id: 'blush', label: 'Blush', swatch: ['#f4b8c8', '#f3e3c0'] },
  { id: 'indigo', label: 'Soft Indigo', swatch: ['#6366f1', '#a78bfa'] },
  { id: 'charcoal-yellow', label: 'Charcoal', swatch: ['#ffc400', '#1a1a1a'] },
];

/** The theme new users (and anyone who never picked one) see: white and pink with falling flowers. */
export const DEFAULT_THEME_ID = 'blossom';

const STORAGE_KEY = 'dayflow-color-theme';
const THEME_CLASSES = COLOR_THEMES.filter((t) => t.id !== 'default-green').map((t) => `theme-${t.id}`);

export function applyColorTheme(id: string | undefined | null) {
  const theme = COLOR_THEMES.some((t) => t.id === id) ? (id as string) : DEFAULT_THEME_ID;
  const root = document.documentElement;
  root.classList.remove(...THEME_CLASSES);
  if (theme !== 'default-green') root.classList.add(`theme-${theme}`);
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    // Storage can be blocked; the theme still applies for this session.
  }
  window.dispatchEvent(new Event(FLOWERS_EVENT));
  return theme;
}

// --- Falling flowers -------------------------------------------------------
// 'on' / 'off' is the user's explicit choice; with no choice the flowers appear
// only on the Blossom theme.
const FLOWERS_KEY = 'dayflow-flowers';
export const FLOWERS_EVENT = 'dayflow-flowers-change';

export function flowersPreference(): 'on' | 'off' | null {
  try {
    const v = localStorage.getItem(FLOWERS_KEY);
    return v === 'on' || v === 'off' ? v : null;
  } catch {
    return null;
  }
}

export function flowersEnabled() {
  const pref = flowersPreference();
  if (pref) return pref === 'on';
  return document.documentElement.classList.contains('theme-blossom');
}

export function setFlowersPreference(on: boolean) {
  try {
    localStorage.setItem(FLOWERS_KEY, on ? 'on' : 'off');
  } catch {
    // Storage can be blocked; nothing else to do.
  }
  window.dispatchEvent(new Event(FLOWERS_EVENT));
}

export const THEME_STORAGE_KEY = STORAGE_KEY;
