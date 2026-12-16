import { useEffect, useState } from 'react';
import { Icon } from './Icon';

/**
 * Light or dark, the same for Studio and Vision: kept in this browser and
 * followed by every open tab. Call `applyStoredTheme()` before the first
 * render so the page does not flash the other theme.
 */

export type Theme = 'dark' | 'light';
const KEY = 'platform.theme';

export function storedTheme(): Theme {
  try {
    const t = localStorage.getItem(KEY);
    if (t === 'light' || t === 'dark') return t;
  } catch {
    /* storage blocked */
  }
  // Dark until someone picks light: the control-room default.
  return 'dark';
}

/** Every useTheme in this page, so one switch updates them all (other tabs hear the storage event). */
const listeners = new Set<(t: Theme) => void>();

export function applyStoredTheme(t: Theme = storedTheme()) {
  document.documentElement.dataset.theme = t;
  document.documentElement.style.colorScheme = t;
  for (const l of listeners) l(t);
}

export function useTheme(): [Theme, (t: Theme) => void] {
  const [theme, set] = useState<Theme>(storedTheme);
  useEffect(() => {
    // Another tab (Studio ↔ Vision) switched.
    const on = (e: StorageEvent) => {
      if (e.key !== KEY) return;
      const t = storedTheme();
      applyStoredTheme(t);
      set(t);
    };
    window.addEventListener('storage', on);
    listeners.add(set);
    return () => {
      window.removeEventListener('storage', on);
      listeners.delete(set);
    };
  }, []);
  return [
    theme,
    (t) => {
      try {
        localStorage.setItem(KEY, t);
      } catch {
        /* this tab only */
      }
      applyStoredTheme(t);
    },
  ];
}

/** The switch for the top right of an app. */
export function ThemeToggle({ className = '' }: { className?: string }) {
  const [theme, setTheme] = useTheme();
  const next = theme === 'dark' ? 'light' : 'dark';
  return (
    <button
      onClick={() => setTheme(next)}
      aria-label={`Switch to ${next} theme`}
      title={`Switch to ${next} theme`}
      className={`grid h-8 w-8 shrink-0 place-items-center rounded-md border border-ink-700 text-ink-300 transition hover:border-ink-500 hover:text-ink-100 ${className}`}
    >
      <Icon name={theme === 'dark' ? 'sun' : 'moon'} className="h-4 w-4" />
    </button>
  );
}
