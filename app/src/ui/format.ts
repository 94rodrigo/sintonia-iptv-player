import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { steadyZone } from '../domain/zones';
import { onVisibility } from '../platform/lifecycle';

function createFormat(language: string, join: (parts: { date: string; time: string }) => string) {
  const timeZone = steadyZone(new Intl.DateTimeFormat().resolvedOptions().timeZone);
  const dates = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(language, { ...options, timeZone });
  const time = dates({ hour: 'numeric', minute: '2-digit' });
  const day = dates({ day: 'numeric', month: 'long', year: 'numeric' });
  const shortDay = dates({ day: 'numeric', month: 'short' });
  const number = new Intl.NumberFormat(language);
  const decimal = new Intl.NumberFormat(language, {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  return {
    time: (value: number) => time.format(value),
    day: (value: number) => day.format(value),
    /** Of a date near today. */
    moment: (value: number) => join({ date: shortDay.format(value), time: time.format(value) }),
    number: (value: number) => number.format(value),
    decimal: (value: number) => decimal.format(value),
  };
}

// Creating Intl objects is slow, so each language has only one set.
const formats = new Map<string, ReturnType<typeof createFormat>>();

export function useFormat() {
  const { i18n } = useTranslation();
  const { language } = i18n;
  let format = formats.get(language);
  if (!format) {
    const t = i18n.getFixedT(language);
    format = createFormat(language, (parts) => t('common.moment', parts));
    formats.set(language, format);
  }
  return format;
}

/** 75.5 minutes becomes 1:15:30. */
export function clock(minutes: number): string {
  const total = Math.max(0, Math.round(minutes * 60));
  const hours = Math.floor(total / 3600);
  const parts = [Math.floor(total / 60) % 60, total % 60];
  if (hours > 0) parts.unshift(hours);
  return parts
    .map((part, index) => (index === 0 ? String(part) : String(part).padStart(2, '0')))
    .join(':');
}

export function useNow(everyMs = 20_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const update = () => setNow(Date.now());
    const timer = setInterval(update, everyMs);
    // The timers may stop while the app is hidden.
    const stop = onVisibility(update);
    return () => {
      clearInterval(timer);
      stop();
    };
  }, [everyMs]);
  return now;
}
