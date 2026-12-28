import { isDesktopOS, isDesktopPointer } from '../../lib/biometrics';

export const CAMERA_OPTIONS = [
  { value: 'user', label: 'Front Camera' },
  { value: 'environment', label: 'Back Camera' }
];

export const DISCREET_TOPIC_OPTIONS = [
  { value: 'all', label: 'All Topics (Rotating)' },
  { value: 'tech', label: 'Tech & Gadgets' },
  { value: 'world', label: 'World News' },
  { value: 'finance', label: 'Finance & Markets' },
  { value: 'science', label: 'Science & Space' }
];

export const DISCREET_SCHEDULE_OPTIONS = [
  { value: 'always', label: 'Always Active (24/7)' },
  { value: 'office', label: 'Office Hours (08:00-19:00)' },
  { value: 'custom', label: 'Custom Schedule Window' }
];

export const IDLE_OPTIONS = [
  { value: '0', label: 'Disabled' },
  { value: '30', label: '30 seconds' },
  { value: '60', label: '1 minute' },
  { value: '120', label: '2 minutes' },
  { value: '300', label: '5 minutes' },
  { value: '600', label: '10 minutes' },
  { value: '900', label: '15 minutes' }
];

export const DESKTOP_CURTAIN_OPTIONS = [
  { value: '30s', label: '30s Hidden (Default)' },
  { value: 'idle', label: 'Idle Only' },
  { value: 'instant', label: 'Instant on Tab Switch' }
];

export const MEDIA_TAB_OPTIONS = [
  { value: 'emoji', label: 'Emoji' },
  { value: 'stickers', label: 'Stickers' },
  { value: 'gifs', label: 'GIFs' }
];

export const SETTINGS_TITLES = {
  profile: 'Profile & Alt Avatars',
  appearance: 'Themes, Colors & Motion',
  notifications: 'Notifications, Sounds & Calls',
  codeemojis: 'Chat Personalization',
  privacy: 'Privacy & Quick Hide',
  sessions: 'Active Sessions',
  import: 'Import Chat History',
  beta: 'Beta Feedback & Profile',
  admin: 'Admin & System Vault'
};

export function getPlatformContext() {
  const isDesktop = isDesktopOS() || isDesktopPointer();
  const ua = typeof navigator !== 'undefined' ? (navigator.userAgent || '') : '';
  const isIos = /iPad|iPhone|iPod/i.test(ua);
  const isBrave = typeof navigator !== 'undefined' && !!navigator.brave;
  const isPwa = typeof window !== 'undefined' && !!(window.matchMedia?.('(display-mode: standalone)')?.matches || window.navigator?.standalone);
  return { isDesktop, isIos, isBrave, isPwa };
}
