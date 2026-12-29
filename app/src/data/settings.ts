/**
 * Small values that must be there before the first screen, and that survive
 * when the TV ends the app. Nothing secret goes here.
 */
const PREFIX = 'sintonia:';

export type SettingName = 'language' | 'session' | 'unfinished';

export function readSetting(name: SettingName): string | null {
  try {
    return localStorage.getItem(PREFIX + name);
  } catch {
    return null;
  }
}

/** Null deletes it. The app goes on without what could not be saved. */
export function writeSetting(name: SettingName, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(PREFIX + name);
    else localStorage.setItem(PREFIX + name, value);
  } catch {
    // No room or no access.
  }
}
