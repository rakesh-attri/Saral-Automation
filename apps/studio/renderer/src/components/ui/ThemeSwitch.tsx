import { Icon } from './Icon';
import { useTheme, type ThemeChoice } from '../../theme/theme';

const OPTIONS: {
  id: ThemeChoice;
  label: string;
  icon: 'themeLight' | 'themeDark' | 'themeSystem';
}[] = [
  { id: 'light', label: 'Light theme', icon: 'themeLight' },
  { id: 'dark', label: 'Dark theme', icon: 'themeDark' },
  { id: 'system', label: 'System theme', icon: 'themeSystem' },
];

/** Theme picker in the Studio header: three icon buttons in a radio group. */
export function ThemeSwitch() {
  const [theme, setTheme] = useTheme();
  return (
    <span className="theme-switch" role="radiogroup" aria-label="Theme">
      {OPTIONS.map((o) => (
        <button
          key={o.id}
          role="radio"
          aria-checked={theme === o.id}
          aria-label={o.label}
          title={o.label}
          onClick={() => setTheme(o.id)}
        >
          <Icon name={o.icon} />
        </button>
      ))}
    </span>
  );
}
