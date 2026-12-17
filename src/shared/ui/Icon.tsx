import type { ReactElement } from 'react';

// Контурные пиктограммы в одной сетке. Цвет наследуется от выбранной темы.
const paths = {
  timer: 'M9 2h6m-3 0v3m6 2 2-2M12 9v5l3 2M20.5 13.5a8.5 8.5 0 1 1-17 0 8.5 8.5 0 1 1 17 0Z',
  tasks: 'M9 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-8M8 11l4 4L21 4',
  plan: 'M3 4v16h18M7 6h6m-3 5h9m-5 5h7',
  clients:
    'M15 20v-1a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v1m10-13a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0ZM16 4a3 3 0 0 1 0 6m1 4a5 5 0 0 1 5 5v1',
  projects: 'M3 7V5a2 2 0 0 1 2-2h5l3 3h7a1 1 0 0 1 1 1v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Zm0 2h18',
  finance: 'M20 6H5a2 2 0 0 1 0-4h12v4M3 4v14a2 2 0 0 0 2 2h15V6m1 5h-5a2 2 0 0 0 0 4h5Z',
  reports: 'M5 4a2 2 0 0 1 2-2h7l5 5v13a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2ZM14 2v6h5M9 12h6m-6 4h5',
  settings:
    'M3 6h3m5 0h10M3 18h10m5 0h3M3 12h10m5 0h3M11 6a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Zm7 6a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Zm0 6a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Z',
  plus: 'M12 5v14M5 12h14',
  grip: 'M9 5h.2M15 5h.2M9 12h.2M15 12h.2M9 19h.2M15 19h.2',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6',
  board: 'M3 4h7v16H3zm11 0h7v11h-7Z',
  list: 'M3 5h1m4 0h13M3 12h1m4 0h13M3 19h1m4 0h13',
  calendar:
    'M6 3v4m12-4v4M3 10h18M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z',
  globe: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM2 12h20M12 2c-6 5-6 15 0 20 6-5 6-15 0-20Z',
  play: 'M6 4l13 8-13 8Z'
};

export function Icon({
  name,
  size = 17
}: {
  name: keyof typeof paths;
  size?: number;
}): ReactElement {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}
