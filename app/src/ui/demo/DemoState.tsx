import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';

export interface SubtitleStyle {
  size: 'small' | 'medium' | 'large';
  color: 'white' | 'yellow';
  background: 'none' | 'shade' | 'solid';
}

interface DemoState {
  subtitleStyle: SubtitleStyle;
  setSubtitleStyle: (style: SubtitleStyle) => void;
}

const DemoContext = createContext<DemoState | null>(null);

/** Lives only while the mockup is open: it saves nothing. */
export function DemoProvider({ children }: { children: ReactNode }) {
  const [subtitleStyle, setSubtitleStyle] = useState<SubtitleStyle>({
    size: 'medium',
    color: 'white',
    background: 'shade',
  });
  const value = useMemo(() => ({ subtitleStyle, setSubtitleStyle }), [subtitleStyle]);
  return <DemoContext.Provider value={value}>{children}</DemoContext.Provider>;
}

export function useDemo(): DemoState {
  const value = useContext(DemoContext);
  if (!value) throw new Error('DemoProvider is missing');
  return value;
}
