const INKS = [
  ['#7d3b34', '#d98e5f', '#2c1a22'],
  ['#2f5d62', '#a7c4a0', '#17303a'],
  ['#4b3f72', '#c08bb5', '#1f1b38'],
  ['#8a6a2f', '#d9b36a', '#33260f'],
  ['#33567d', '#8fb7d3', '#14253c'],
  ['#5c6b3c', '#b9bf7a', '#232b17'],
] as const;

const SCENES = [
  // Sun over the sea.
  ['M0 0h160v160H0z', 'M80 40a26 26 0 1 1-.1 0z', 'M0 92q20-8 40 0t40 0 40 0 40 0v68H0z'],
  // Hills.
  ['M0 0h160v160H0z', 'M-10 110 50 40l60 70zM70 110l45-50 55 50z', 'M0 104q80-26 160 0v56H0z'],
  // Lighthouse.
  ['M0 0h160v160H0z', 'M84 46 160 24v44z', 'M66 44h20l8 72H58zM0 108q80-16 160 0v52H0z'],
  // Window at night.
  ['M0 0h160v160H0z', 'M52 34h56v70H52z', 'M78 34h4v70h-4zM52 66h56v4H52zM0 116h160v44H0z'],
  // Road.
  ['M0 0h160v160H0z', 'M0 78h160v82H0z', 'M74 78h12l50 82H24z'],
] as const;

/** Stands in for a poster, a frame or a channel picture. Decorative. */
export function Artwork({ seed }: { seed: number }) {
  const inks = INKS[seed % INKS.length] ?? INKS[0];
  const scene = SCENES[(seed * 3 + Math.floor(seed / 6)) % SCENES.length] ?? SCENES[0];
  return (
    <svg className="artwork" viewBox="0 0 160 160" preserveAspectRatio="xMidYMid slice" aria-hidden>
      {scene.map((path, index) => (
        <path key={path} d={path} fill={inks[index]} />
      ))}
    </svg>
  );
}

/** Two letters where the provider sends no logo. */
export function ChannelMark({ name, seed }: { name: string; seed: number }) {
  const inks = INKS[seed % INKS.length] ?? INKS[0];
  const words = name.split(' ').filter((word) => /^[\p{L}\d]/u.test(word));
  const letters = words.length > 1 ? `${words[0]?.[0]}${words[words.length - 1]?.[0]}` : name[0];
  return (
    <span className="mark" style={{ background: inks[0] }} aria-hidden="true">
      {letters}
    </span>
  );
}
