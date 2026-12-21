import { useState, type ReactElement } from 'react';

export function ProjectLogo({
  name,
  logo,
  size = 32
}: {
  name: string;
  logo: string | null;
  size?: number;
}): ReactElement {
  const [broken, setBroken] = useState<string>();
  const letters = name
    .trim()
    .split(/[\s\-–—]+/u)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => Array.from(word)[0]?.toLocaleUpperCase() ?? '')
    .join('');
  let hue = 240;
  for (const x of name) hue = (hue * 31 + x.codePointAt(0)!) % 360;
  return (
    <span
      className="project-logo"
      aria-hidden="true"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.39) }}
    >
      {logo && logo !== broken ? (
        <img src={logo} alt="" draggable={false} onError={() => setBroken(logo)} />
      ) : (
        <span
          style={{ backgroundColor: 'hsl(' + hue + ' 36% 28%)', color: 'hsl(' + hue + ' 70% 88%)' }}
        >
          {letters || 'П'}
        </span>
      )}
    </span>
  );
}
