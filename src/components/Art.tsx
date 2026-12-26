import type { MasteryLevel } from '../types';

const paths = {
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
  Egg: 'M12 2c-5 0-8 9-8 13a8 7 0 0 0 16 0c0-4-3-13-8-13Z',
  Hatchling: 'M6 13V9a6 6 0 0 1 12 0v4M10 8v1m4-1v1m-3 2h2M3 12l5 3 4-2 4 2 5-3q-1 10-9 10T3 12Z',
  Chick: 'M4 11a8 8 0 1 1 16 0v3a8 7 0 0 1-16 0ZM9 9v1m6-1v1m-5 2h4l-2 2Z M1 14l4 3m18-3-4 3',
  Eagle: 'M2 5l9 5 2-4h4l3 3-4 1 6-1-4 6-5 1-4 5-3-2 3-5-5-3Z',
  Crown: 'M4 16 2 5l6 5 4-8 4 8 6-5-2 11ZM5 20h14',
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

// Layered vector scenery for the countdown banner.
export function Castle() {
  return (
    <svg
      className="castle"
      aria-hidden="true"
      viewBox="0 0 356 120"
      preserveAspectRatio="xMaxYMid slice"
    >
      <defs>
        <radialGradient id="sky" cx=".75" cy=".91" r=".76">
          <stop stopColor="#ee9ac8" />
          <stop offset=".37" stopColor="#814495" />
          <stop offset=".75" stopColor="#271653" />
          <stop offset="1" stopColor="#100c31" />
        </radialGradient>
        <linearGradient id="shade">
          <stop stopColor="#0b0828" />
          <stop offset=".32" stopColor="#0b0828" stopOpacity=".88" />
          <stop offset=".63" stopColor="#0b0828" stopOpacity="0" />
        </linearGradient>
        <g id="turret" fill="#140e37">
          <path d="M-7 0v-26h-2L0-51l9 25H7V0Z" />
          <path fill="#815091" d="M-9-26 0-51l-4 25h3V0h-6v-26Z" />
          <path fill="#492661" d="M-9-26H8v3H-9zM-7-17h14v2H-7Z" />
          <path fill="#ffb465" d="M-5-22h2v4h-2zm6 0h2v4H1zm0 11h2v4H1zM-5-9h2v4h-2z" />
        </g>
        <path id="pine" d="M0 0h10L7-6h2l-3-6h2L5-22 2-12h2l-3 6h2Z" />
      </defs>
      <path fill="url(#sky)" d="M0 0h356v120H0z" />
      {Array.from({ length: 78 }, (_, i) => (
        <circle
          key={i}
          cx={112 + ((i * 83) % 244)}
          cy={(i * i * 13) % 79}
          r={i % 7 === 1 ? 0.95 : 0.48}
          fill={i % 3 ? '#cf9eff' : '#ffd796'}
        />
      ))}
      <path
        fill="#ffe199"
        style={{ filter: 'drop-shadow(0 0 5px #ff9383)' }}
        d="M248 10a11 11 0 1 0 12 16 12 12 0 0 1-12-16"
      />
      <path fill="#b67abc" opacity=".4" d="m169 57 34-2 7-4 12 1 22 4Zm84-13 17-3 5-3 12 3h15Z" />
      <path fill="#774593" d="M100 93l67-31 18 8 25-12 16 8 33-19 35 22 34-26 28 10v67H100Z" />
      <path
        fill="#b376ba"
        d="m225 67 34-20-7 10-8 1-15 10 8-8Zm36-18 17 15-10-4ZM184 72l26-14-10 10Z"
      />
      <path fill="#502d79" d="m116 101 63-21 17 3 23-13 26 10 35-18 15 3 40-15 21 2v68H116Z" />
      <path fill="#341d5b" d="m100 90 58-13 42 19 18-6 12 5 58-22 52-10 16 8v49H100Z" />
      <g fill="#251444">
        {Array.from({ length: 47 }, (_, i) => (
          <use
            key={i}
            href="#pine"
            transform={`translate(${142 + i * 4} ${94 + 14 * Math.sin(i / 10)}) scale(${0.25 + ((i * 7) % 13) / 24})`}
          />
        ))}
      </g>
      <path fill="#241540" d="m203 120 47-24 9-2 14-23 19-7 28 1 13-9 23-2v66Z" />
      <path
        fill="#70407a"
        d="m243 101 16-7 14-23 28-4-23 9-6 14-5 3-11 20 6-18Zm41-22 21-11-12 9-13 24Z"
      />
      <g shapeRendering="crispEdges">
        <use href="#turret" transform="translate(300 68) scale(.9)" />
        <use href="#turret" transform="translate(313 65) scale(1.08)" />
        <path stroke="#ed9061" d="M313 12V3" />
        <path fill="#ef586a" d="M314 3h11l-3 2 3 2h-11z" />
        <use href="#turret" transform="translate(327 63) scale(.75)" />
        <path fill="#2a1648" d="M281 70V47h8v4h8v-4h6v4h9v-4h8v4h8v-4h8v19Z" />
        <path
          className="lamps"
          stroke="#eb945e"
          strokeWidth="3"
          strokeDasharray="2 4"
          d="M283 55H334M288 61h42"
        />
        <use href="#turret" transform="translate(285 70) scale(.68)" />
        <use href="#turret" transform="translate(341 62) scale(.95)" />
      </g>
      <g fill="#0d0927">
        {Array.from({ length: 40 }, (_, i) => (
          <use
            key={i}
            href="#pine"
            transform={`translate(${158 + i * 5} ${122 - Math.max(i - 21, 0) * 2.05}) scale(${0.38 + ((i * 11) % 15) / 20 + i ** 4 / 1200000})`}
          />
        ))}
      </g>
      <path fill="#0d0927" d="M112 120v-17l59-2 52 16 49-6 84-37v46Z" />
      <path fill="url(#shade)" d="M0 0h356v120H0z" />
    </svg>
  );
}
