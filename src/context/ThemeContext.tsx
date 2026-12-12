import React, { createContext, useContext, useState, useCallback, useEffect } from 'react';
import { getPlayerSettings, savePlayerSettings } from '../services/storage';

interface ThemeContextValue {
  isLightMode: boolean;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  isLightMode: false,
  toggleTheme: () => {},
});

function syncRootThemeClass(light: boolean) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (light) {
    root.classList.remove('dark');
  } else {
    root.classList.add('dark');
  }
}

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [isLightMode, setIsLightMode] = useState<boolean>(() => {
    const initial = getPlayerSettings().lightMode;
    syncRootThemeClass(initial);
    return initial;
  });

  useEffect(() => {
    syncRootThemeClass(isLightMode);
  }, [isLightMode]);

  const toggleTheme = useCallback(() => {
    setIsLightMode((prev) => {
      const next = !prev;
      syncRootThemeClass(next);
      savePlayerSettings({ lightMode: next });
      return next;
    });
  }, []);

  return (
    <ThemeContext.Provider value={{ isLightMode, toggleTheme }}>
      {children}
    </ThemeContext.Provider>
  );
};

export const useTheme = () => useContext(ThemeContext);
