import { tr } from '../i18n';
import { useRef } from 'react';
import { Icon } from './Art';
import '../styles/exam.css';

export function Crest({ won }: { won: boolean }) {
  return (
    <svg
      className="crest"
      viewBox="0 0 120 120"
      aria-hidden="true"
      stroke="#261336"
      strokeLinejoin="round"
      strokeWidth="2"
    >
      <path fill="#ba283c" d="M34 62L23 115L44 104L54 117L64 70L69 117L80 104L98 115L86 62Z" />
      <circle cx="60" cy="58" r="45" fill="#cb7133" />
      <circle cx="60" cy="55" r="44" fill="#ffda74" />
      <circle cx="60" cy="55" r="38" fill="#642444" />
      <path fill="#301836" d="M60 20L93 38V70L60 93L27 70V38Z" />
      {won ? (
        <g fill="#ffd55f">
          <path d="M32 46L49 54L60 31L71 54L88 46L79 71H41Z" />
          <path
            fill="#fff1b2"
            d="M41 71H79V78H41ZM60 12L64 22L75 25L64 28L60 38L56 28L45 25L56 22Z"
          />
          <path fill="#e8424a" d="M60 50L66 59L60 67L54 59Z" />
        </g>
      ) : (
        <g>
          <path
            fill="#f59138"
            d="M40 41L18 33L5 13L8 43L36 62L51 58ZM80 41L102 33L115 13L112 43L84 62L69 58Z"
          />
          <path fill="#ffdf81" d="M6 16L14 37L41 46L18 33ZM114 16L106 37L79 46L102 33Z" />
          <path fill="#914660" d="M33 39L60 24L87 39L93 68L60 94L27 68Z" />
          <path fill="#491c40" d="M60 24L87 39L93 68L60 94Z" />
          <path
            fill="#ffcd62"
            d="M33 48L60 59L87 48L80 18L68 31L60 7L52 31L40 18ZM60 57L70 70L60 93L50 70Z"
          />
          <path
            fill="#ff5051"
            d="M60 23L67 37L60 48L53 37ZM32 51L55 62L52 68L36 64ZM88 51L65 62L68 68L84 64Z"
          />
          <path stroke="#fff4ba" strokeWidth="3" d="M38 58L49 63M82 58L71 63" />
        </g>
      )}
      <path
        stroke="none"
        fill="#fff0a4"
        d="M16 67L19 75L27 78L19 81L16 89L13 81L5 78L13 75ZM101 5L103 11L109 13L103 15L101 21L99 15L93 13L99 11Z"
      />
    </svg>
  );
}
export function BossBanner({ won = false }: { won?: boolean }) {
  return (
    <section className={'ultimate' + (won ? ' victory' : '')}>
      <Crest won={won} />
      <div>
        <small>HKDSE · {won ? tr('COMMEMORATIVE BADGE') : tr('EXAM EVE')}</small>
        <h2>{won ? tr('CROWN OF COURAGE') : tr('ULTIMATE BOSS')}</h2>
        <b>{won ? tr('Final blind cleared') : tr('One day to go · Final review')}</b>
      </div>
    </section>
  );
}
export function BossPreview() {
  const ref = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button className="boss-preview" type="button" onClick={() => ref.current?.showModal()}>
        <Icon name="skull" /> {tr('Preview Ultimate Boss')} <Icon name="arrow" />
      </button>
      <dialog className="boss-modal" ref={ref}>
        <div className="stack">
          <h2>{tr('EXAM EVE · PREVIEW')}</h2>
          <BossBanner />
          <p>
            {tr(
              'The day before Papers 1 & 2, face up to 18 of your weakest due words. Earn +2 Mult for each correct answer without a hint. Finish the round to earn the badge. This preview leaves your progress untouched.',
            )}
          </p>
          <BossBanner won />
          <button className="secondary" type="button" onClick={() => ref.current?.close()}>
            {tr('Close preview')}
          </button>
        </div>
      </dialog>
    </>
  );
}
