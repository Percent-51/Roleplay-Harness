import { createContext, useContext, useEffect, useState } from 'react';
import type { Context, ReactNode } from 'react';

export const DEFAULT_WORK_COVER_URL = '/assets/rph/work-default-cover.png';
type CoverReads = ReadonlyMap<string, object>;
let coverCatalog: Context<CoverReads> | undefined;
// The host registers the factory before React renders; registration must not invoke React APIs.
const catalogContext = () => coverCatalog ??= createContext<CoverReads>(new Map());

export function CoverCatalog({ value, children }: { value: CoverReads; children: ReactNode }) {
  const { Provider } = catalogContext();
  return <Provider value={value}>{children}</Provider>;
}

type Props = { coverUrl?: string | null; title?: string; className?: string; alt?: string };
type Failure = { url: Props['coverUrl']; read: object | undefined; fallback: boolean };

// A fresh catalog row lets the same original URL load again without remounting the card.
export function RealCover({ coverUrl, title, className = 'od-media', alt = '' }: Props) {
  const catalog = useContext(catalogContext());
  const read = coverUrl ? catalog.get(coverUrl) : undefined;
  const [failure, setFailure] = useState<Failure | null>(null);
  useEffect(() => setFailure(previous => previous?.url === coverUrl ? previous : null), [coverUrl]);
  const currentFailure = failure && failure.url === coverUrl && failure.read === read ? failure : null;
  const failed = Boolean(coverUrl && currentFailure);
  const fallback = !coverUrl || failed;
  const state = failed ? 'failed' : !coverUrl ? 'missing' : 'actual';
  // 无封面或原封面读不到：主题色柔和渐变 + 排版书名，不显示任何报错文字，不裁切 3:4 外框。
  if (fallback) return <TypesetCover className={className} title={title} state={state} />;
  return <img className={className} src={coverUrl!} alt={alt || title || ''} data-cover-state={state}
    onError={() => setFailure({ url: coverUrl, read, fallback: true })} />;
}

function titleSeed(title: string) { let h = 0; for (const ch of title) h = (h * 31 + ch.codePointAt(0)!) % 360; return h; }
export function TypesetCover({ className = 'od-media', title, state = 'missing' }: { className?: string; title?: string; state?: string }) {
  const name = title?.trim() || '未命名作品', seed = titleSeed(name);
  return <div className={`${className} rph-default-work-cover rph-typeset-cover`} data-cover-state={state} role="img" aria-label={`${name}：作品封面`}
    style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', padding: '12%', boxSizing: 'border-box',
      background: `linear-gradient(${150 + seed % 40}deg, color-mix(in srgb, var(--accent, #2b7de9) ${18 + seed % 10}%, var(--bg-elevated, #fff)), color-mix(in srgb, var(--accent, #2b7de9) 6%, var(--bg-base, #f6f9fc)))`,
      color: 'var(--text-primary, #182438)' }}>
    <span style={{ fontFamily: 'var(--font-serif, "Noto Serif SC", "Songti SC", serif)', fontWeight: 600, fontSize: 'clamp(12px, 1.1em, 22px)', lineHeight: 1.45,
      letterSpacing: '0.06em', textAlign: 'center', overflowWrap: 'anywhere', display: '-webkit-box', WebkitLineClamp: 4, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{name}</span>
  </div>;
}
