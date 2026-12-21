import type { ReactElement } from 'react';

// Контурные пиктограммы в одной сетке. Цвет наследуется от выбранной темы.
const paths = {
  help: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM9 9a3 3 0 1 1 5 2c-1 1-2 1-2 3m0 3h.01',
  archive: 'M3 4h18v5H3zM5 9v11h14V9M10 13h4',
  compass: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0ZM16 8l-2.5 5.5L8 16l2.5-5.5Z',
  demo: 'm3 7 9-5 9 5-9 5-9-5Zm0 5 9 5 9-5M3 17l9 5 9-5',
  reset: 'M3 4v6h6M3 10a9 9 0 1 1 1 7',
  exit: 'M10 3H4v18h6m-1-9h12m-5-5 5 5-5 5',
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
  edit: 'M4 16 16.5 3.5a2.8 2.8 0 0 1 4 4L8 20l-5 1ZM14 6l4 4',
  check: 'M4 12l5 5L20 6',
  left: 'm15 6-6 6 6 6',
  right: 'm9 6 6 6-6 6',
  back: 'M20 12H4m7-7-7 7 7 7',
  plus: 'M12 5v14M5 12h14',
  trash: 'M3 6h18M9 6V3h6v3m-10 0 1 15h12l1-15m-9 4v7m4-7v7',
  phone: 'M8 3H5a2 2 0 0 0-2 2 17 17 0 0 0 16 16 2 2 0 0 0 2-2v-3l-5-2-2 2a14 14 0 0 1-6-6l2-2Z',
  email: 'M3 6a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1ZM3 6l9 7 9-7',
  telegram: 'M3 11 21 4l-3 16-7-6-3 3v-4Zm5 2 8-5-5 6',
  whatsapp: 'M4 16a9 9 0 1 1 4 4l-5 1ZM9 8l1 2-1 1a9 9 0 0 0 4 4l1-1 2 1c-1 4-11-3-7-7Z',
  instagram:
    'M8 3h8a5 5 0 0 1 5 5v8a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5V8a5 5 0 0 1 5-5ZM16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0Zm1-5h.2',
  other: 'M3 5h18v13H9l-5 3v-3H3Zm5 5h.1m3.9 0h.1m3.9 0h.1',
  external: 'M14 4h6v6m0-6L10 14m0-9H5a1 1 0 0 0-1 1v13a1 1 0 0 0 1 1h13a1 1 0 0 0 1-1v-5',
  grip: 'M9 5h.2M15 5h.2M9 12h.2M15 12h.2M9 19h.2M15 19h.2',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6',
  board: 'M3 4h7v16H3zm11 0h7v11h-7Z',
  list: 'M3 5h1m4 0h13M3 12h1m4 0h13M3 19h1m4 0h13',
  calendar:
    'M6 3v4m12-4v4M3 10h18M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z',
  globe: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM2 12h20M12 2c-6 5-6 15 0 20 6-5 6-15 0-20Z',
  infinity:
    'M12 12C9 8 7.5 6.5 5.5 6.5a5.5 5.5 0 0 0 0 11C10 17.5 14 6.5 18.5 6.5a5.5 5.5 0 0 1 0 11C16.5 17.5 15 16 12 12Z',
  focus:
    'M4 9V6a2 2 0 0 1 2-2h3m6 0h3a2 2 0 0 1 2 2v3m0 6v3a2 2 0 0 1-2 2h-3M9 20H6a2 2 0 0 1-2-2v-3m10.5-3a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Z',
  pause: 'M8 5v14m8-14v14',
  stop: 'M5 5h14v14H5Z',
  coffee: 'M3 9h14v6a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5Zm14 0h1a3 3 0 0 1 0 6h-1M7 3v2m4-2v2',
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
