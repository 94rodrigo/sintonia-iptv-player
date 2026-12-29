import qrcode from 'qrcode-generator';
import { useMemo } from 'react';

export function QrCode({ text, label }: { text: string; label: string }) {
  const { size, cells } = useMemo(() => {
    const code = qrcode(0, 'M');
    code.addData(text);
    code.make();
    const count = code.getModuleCount();
    const path = Array.from({ length: count * count }, (_, index) => index)
      .filter((index) => code.isDark(Math.floor(index / count), index % count))
      .map((index) => `M${index % count} ${Math.floor(index / count)}h1v1h-1z`)
      .join('');
    return { size: count, cells: path };
  }, [text]);
  // The standard asks for four white modules around it.
  return (
    <svg className="qr" viewBox={`-4 -4 ${size + 8} ${size + 8}`} role="img" aria-label={label}>
      <path d={cells} shapeRendering="crispEdges" />
    </svg>
  );
}
