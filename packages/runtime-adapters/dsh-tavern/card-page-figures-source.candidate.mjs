import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const CARD_PAGE_FIGURES_UPSTREAM = '634e3a202254bbc705c6d6fe308a2127adea6e7e';
export const CARD_PAGE_ASSETS_FILE = 'tavern-plugin/packages/dsh-tavern-stage/lib/domain/card-page-assets.js';

function once(source, before, after) {
  if (source.split(before).length !== 2) throw Object.assign(new Error('固定 Tavern 的卡页素材源码不匹配 PR #1022'), { code: 'DSHT_CARD_PAGE_FIGURES_SOURCE' });
  return source.replace(before, after);
}

/** Exact upstream PR #1022 backport, retaining the original module location. */
export function transformCardPageFigures(source) {
  let text = String(source);
  text = once(text, 'export const CARD_PAGE_THUMB_SIZES', "import { selectPackFigure } from './asset-pack-presentation.js'\nexport const CARD_PAGE_THUMB_SIZES");
  text = once(text, '// ref {kind, id, variant?, file?, size?}', "// kind 'figures': id is a figure id or name, variant an outfit key, file 'avatar' (default), 'sprite', or an emotion id (its sprite).\n// ref {kind, id, variant?, file?, size?}");
  text = once(text, '    const asset = (await snapshot(packId))?.manifest?.assets?.find(item => item.kind === ref.kind && item.id === ref.id)', `    const pack = await snapshot(packId)
    if (ref.kind === 'figures') {
      const hash = figureMedia(pack, ref)
      if (hash) return { packId, hash, ...(CARD_PAGE_THUMB_SIZES.includes(ref.size) ? { size: ref.size } : {}) }
      continue
    }
    const asset = pack?.manifest?.assets?.find(item => item.kind === ref.kind && item.id === ref.id)`);
  text = once(text, '// The entries of one kind', `function findFigure(pack, id) {
  return Object.values(pack?.figures || {}).find(figure => figure.enabled && (figure.id === id || figure.name === id))
}

function figureMedia(pack, ref) {
  const figure = findFigure(pack, ref.id)
  if (!figure) return null
  const file = ref.file || 'avatar', isAvatar = file === 'avatar'
  const selected = selectPackFigure(figure, pack.sprites || {}, { outfitKey: ref.variant, ...(isAvatar || file === 'sprite' ? {} : { emotion: file }) })
  if (isAvatar) return selected.avatar || null
  const src = selected.state?.stage?.src || selected.state?.src
  return (src && selected.outfit?.sprite?.assets?.[src]) || selected.avatar || null
}

// The entries of one kind`);
  text = once(text, '    for (const asset of pack?.manifest?.assets || []) {', `    if (kind === 'figures') {
      for (const figure of Object.values(pack?.figures || {})) {
        if (!figure.enabled || seen.has(figure.id)) continue
        seen.add(figure.id)
        out.push({ id: figure.id, name: figure.name || figure.id, ...(figure.description ? { description: figure.description } : {}), variants: figure.outfits.filter(outfit => outfit.enabled).map(outfit => outfit.key) })
      }
      continue
    }
    for (const asset of pack?.manifest?.assets || []) {`);
  return text;
}

export function installCardPageFiguresSource(sourceRoot, observed = () => {}) {
  const target = pathToFileURL(resolve(sourceRoot, CARD_PAGE_ASSETS_FILE)).href;
  return registerHooks({ load(url, context, nextLoad) {
    const value = nextLoad(url, context);
    if (url !== target) return value;
    if (value.format !== 'module' || value.source == null) throw new Error('卡页素材须由原生 ESM 模块加载');
    const source = transformCardPageFigures(Buffer.isBuffer(value.source) ? value.source.toString('utf8') : value.source);
    observed({ module: CARD_PAGE_ASSETS_FILE, upstream: CARD_PAGE_FIGURES_UPSTREAM });
    return { ...value, source };
  } });
}
