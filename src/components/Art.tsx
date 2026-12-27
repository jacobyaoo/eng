import type { MasteryLevel } from '../types';

const paths = {
  keyboard: "M2 5h20v14H2zM5 9h1m3 0h1m3 0h1m3 0h1M5 12h1m3 0h1m3 0h1m3 0h1M8 15h8",
  star: 'M12 2l3 6.5 7 1-5 5 1.2 7L12 18l-6.2 3.5 1.2-7-5-5 7-1Z',
  search: 'M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0M16 16l6 6',
  swords:
    'm3 3 4 1 12 12-3 3L4 7zM14 20l6-6m-3 3 5 5M14 7l3-3 4-1-1 4-3 3M7 14l-3 3 3 3 3-3M4 14l6 6m-3-3-5 5',
  chart: 'M3 20v-6h4v6zM10 20V9h4v11zM17 20V4h4v16z',
  calendar: 'M3 5h18v16H3zM8 3v4m8-4v4M3 10h18M8 14h2m4 0h2m-8 3h2',
  Home: 'M3 21V9h5v3h8V9h5v12H3Zm0-12V4m5 5V4m8 5V4m5 5V4M10 21v-4a2 2 0 0 1 4 0v4M12 12V2l5 2-5 2',
  'Word Bank': 'M12 6Q7 3 2 5v15q5-2 10 1 5-3 10-1V5q-5-2-10 1v15',
  Import: 'M12 2v13m-5-5 5 5 5-5M3 15v4a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-4',
  Settings:
    'M10 2h4l1 3 3 1 2 0 2 4-2 2v2l2 2-2 4-3-1-2 1-1 2h-4l-1-2-2-1-3 1-2-4 2-2v-2l-2-2 2-4h3l2-1z M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
  flame: 'M12 22C1 22 3 11 6 9q0 4 3 4c5-4-1-8 3-12 1 6 8 7 8 14 0 4-3 7-8 7Z',
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 6v6l5 3',
  arrow: 'M3 12h17m-7-7 7 7-7 7',
  backup: 'M6 17a5 5 0 0 1-1-10 7 7 0 0 1 13 1 5 5 0 0 1 0 9M12 22V11m-4 4 4-4 4 4',
  close: 'M5 5l14 14M19 5 5 19',
  sound: 'M3 9h4l5-5v16l-5-5H3ZM16 9q3 3 0 6m3-10q6 7 0 14',
  hint: 'M9 16c0-3-4-3-4-8a7 7 0 1 1 14 0c0 5-4 5-4 8ZM10 19h4m-3 3h2',
  check: 'M3 12l6 6L21 5',
  speed: 'M2 5v14l9-7ZM13 5v14l9-7Z',
  erase: 'M2 12l6-8h14v16H8ZM11 9l6 6m0-6-6 6',
  spade: 'M12 2C9 6 2 9 2 14a5 5 0 0 0 9 3l-2 5h6l-2-5a5 5 0 0 0 9-3c0-5-7-8-10-12Z',
  diamond: 'M12 1 22 12 12 23 2 12Z',
  skull:
    'M7 17a8 8 0 0 1-4-7 9 8 0 0 1 18 0 8 8 0 0 1-4 7v4H7ZM8 11h1v1H8zm7 0h1v1h-1zM10 18v3m4-3v3',
};
export function Icon({ name, size = 20 }: { name: keyof typeof paths; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.85"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}
export const levels: MasteryLevel[] = ['Egg', 'Hatchling', 'Chick', 'Eagle', 'Crown'];

export function Chip({ symbol }: { symbol: 'spade' | 'diamond' | 'skull' }) {
  return (
    <span aria-hidden="true" className={'chip ' + symbol}>
      <span>
        <Icon name={symbol} size={27} />
      </span>
    </span>
  );
}

export function Sprite({ name }: { name: MasteryLevel | 'book' | 'sword' | 'flame' }) {
  return <img className="sprite" src={'/art/' + name + '.png'} alt="" />;
}
