import { messages } from './zh';

export type Language = 'zh-CN' | 'en';
const key = 'word-dungeon-language';
function initialLanguage(): Language {
  try {
    if (localStorage.getItem(key) === 'en') return 'en';
  } catch {
    /* Storage is optional for language selection. */
  }
  return 'zh-CN';
}
export let language = initialLanguage();
export function selectLanguage(value: Language) {
  language = value;
  try {
    localStorage.setItem(key, value);
  } catch {
    /* Keep this session's choice. */
  }
}
export function tr(key: string): string {
  if (language === 'en') return key;
  if (Object.hasOwn(messages, key)) return messages[key];
  return key
    .replace(/^(\d+)x Combo$/, '$1 次连击')
    .replace(/^FSRS Interval \((\d+)d\)$/, '复习间隔（$1 天）')
    .replace(/^GitHub (\d+) · .+$/, 'GitHub $1 · 请检查 Gist ID 和令牌权限。');
}

// Match only known starter glosses. Never rewrite stored senses or backups.
const glosses = new Map(
  Object.entries({
    '減輕；緩和': '减轻；缓和',
    'v. 減輕；緩和': 'v. 减轻；缓和',
    '實施；執行': '实施；执行',
    'v. 實施；執行': 'v. 实施；执行',
    '靜止的；不動的': '静止的；不动的',
    'adj. 靜止的；不動的': 'adj. 静止的；不动的',
    '處理；應對': '处理；应对',
    '處理；應對；地址': '处理；应对；地址',
    'v. 處理；應對；n. 地址': 'v. 处理；应对；n. 地址',
    減輕負擔: '减轻负担',
    'phr. 減輕負擔': 'phr. 减轻负担',
    '對⋯構成威脅': '对⋯构成威胁',
    'phr. 對⋯構成威脅': 'phr. 对⋯构成威胁',
    優先考慮: '优先考虑',
    'v. 優先考慮': 'v. 优先考虑',
    行為: '行为',
    'n. 行為': 'n. 行为',
    可持續的: '可持续的',
    'adj. 可持續的': 'adj. 可持续的',
    '無障礙程度；可達性': '无障碍程度；可达性',
    'n. 無障礙程度；可達性': 'n. 无障碍程度；可达性',
    鼓勵: '鼓励',
    'v. 鼓勵': 'v. 鼓励',
    考慮到: '考虑到',
    'phr. 考慮到': 'phr. 考虑到',
    '缺點；弊端': '缺点；弊端',
    'n. 缺點；弊端': 'n. 缺点；弊端',
    提高意識: '提高意识',
    'phr. 提高意識': 'phr. 提高意识',
    負擔得起的: '负担得起的',
    'adj. 負擔得起的': 'adj. 负担得起的',
    '促成；導致': '促成；导致',
    'phr. 促成；導致': 'phr. 促成；导致',
  }),
);
export function displayMeaning(value: string) {
  return language === 'zh-CN' ? (glosses.get(value) ?? value) : value;
}
