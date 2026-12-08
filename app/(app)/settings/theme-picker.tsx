'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { REP_THEMES, repThemeCookie, type RepTheme } from '@/lib/rep/theme';
import styles from '../signal.module.css';

export function ThemePicker({ initialTheme }: { initialTheme: RepTheme }) {
  const router = useRouter();
  const [theme, setTheme] = useState(initialTheme);

  return (
    <fieldset className={styles.tile}>
      <legend className={styles.label}>Appearance</legend>
      <div className={styles.themeOptions}>
        {REP_THEMES.map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={theme === option}
            onClick={(event) => {
              document.cookie = repThemeCookie(option, window.location.protocol === 'https:');
              const shell = event.currentTarget.closest<HTMLElement>('[data-rep-shell]');
              if (shell) shell.dataset.theme = option;
              setTheme(option);
              router.refresh();
            }}
          >
            {option}
          </button>
        ))}
      </div>
    </fieldset>
  );
}
