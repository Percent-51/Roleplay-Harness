// SPDX-License-Identifier: AGPL-3.0
import { materializeAnchor } from '../team-engine/multi-anchor.mjs';
import { compileLwWork, loadLwWorkPackage, scenePolicy } from './schema.mjs';

// 只把该底本可用的声明编回 raw，冷开和首次挂载使用同一份投影。
export function materializeWorkAnchor(source, plan, selection) {
  const src = typeof source === 'string' ? loadLwWorkPackage(source).raw : source;
  const base = materializeAnchor(src, plan, selection);
  if (src.scenePerception === undefined && src.narrationMode === undefined) return base;
  const { raw, anchor } = JSON.parse(base.anchorBase);
  if (src.narrationMode !== undefined) raw.narrationMode = src.narrationMode;
  if (src.scenePerception !== undefined) {
    const actors = base.library.index.charactersById;
    raw.scenePerception = scenePolicy(src.scenePerception, actors, { crop: true });
    const labels = [...Object.values(raw.scenePerception.appearance), ...Object.values(raw.scenePerception.recognition)
      .flatMap(row => Object.values(row).map(rule => rule.alias).filter(Boolean))];
    for (const { id, name, core } of src.characters.fixed) {
      if (actors.has(id)) continue;
      const hidden = [name, core?.identity, core?.anchorA, core?.desireFearB, core?.boundaryF].filter(Boolean);
      const idPattern = new RegExp(`(?<![a-zA-Z0-9_])${RegExp.escape(id)}(?![a-zA-Z0-9_])`);
      check(!labels.some(text => idPattern.test(text) || hidden.some(value => text.includes(value))), 'scenePerception 越界称呼');
    }
  }
  const work = { ...compileLwWork(raw), anchor: base.anchor };
  return Object.freeze(Object.defineProperty(work, 'anchorBase', { value: JSON.stringify({ raw, anchor }) }));
}

export function requireAnchorDeclaration(ok, field) {
  if (!ok) throw Object.assign(new Error(`作品锚点声明无效：${field}`), { code: 'LW_ANCHOR_INVALID' });
}
const check = requireAnchorDeclaration;
const text = s => typeof s === 'string' && s.trim() && !s.includes('\0');
const id = s => text(s) && s.length <= 128 && s === s.trim() && !['__proto__', 'prototype', 'constructor'].includes(s);
const record = v => v && typeof v === 'object' && !Array.isArray(v);
const ids = list => Array.isArray(list) && list.every(id) && new Set(list).size === list.length;
const fields = (v, keys) => record(v) && Object.keys(v).every(k => keys.includes(k));

// Only the host keeps the plan. Validate every possible seat, not just the default opening.
export function validateAnchorDeclaration(raw) {
  const plan = raw.anchorPlan;
  if (plan === undefined) return;
  check(fields(plan, ['format', 'anchors', 'imageIds']) && plan.format === 'lw-anchors/v1' &&
    Array.isArray(plan.anchors) && plan.anchors.length > 0 && plan.anchors.length <= 64 &&
    ids(plan.anchors.map(a => a?.id)) && id(raw.manifest?.id) && text(raw.manifest.version), 'anchorPlan');
  const bound = { workId: raw.manifest.id, version: raw.manifest.version, anchors: plan.anchors };
  const source = { ...raw };
  delete source.anchorPlan; // The selector is already separate; do not clone every seat's history for each cut.
  check(Array.isArray(raw.characters?.fixed) && Array.isArray(raw.lore?.locations) && Array.isArray(raw.openings), '底本');
  const possibleImages = new Set(['cover']);
  let total = 0;
  for (const cut of plan.anchors) {
    const { seats = [], relations = [], positions, external } = cut;
    const opening = raw.openings.find(o => o.id === cut.openingId);
    check(fields(cut, ['id','historyId','label','openingId','time','openingMinuteOfDay','premise','summary',
      'locationIds','positions','present','entryIds','ruleIds','ledgerKeys','external','seats','relations']) &&
      id(cut.historyId) && id(cut.openingId) && [cut.label, cut.premise, cut.summary].every(text) &&
      Number.isSafeInteger(cut.time) && Number.isInteger(cut.openingMinuteOfDay) &&
      [cut.locationIds, cut.entryIds, cut.ruleIds, cut.ledgerKeys].every(ids) && record(positions) &&
      Object.keys(positions).every(id) && !Object.hasOwn(positions,'player') && opening &&
      ids(cut.present === undefined ? opening.present : cut.present) &&
      (!cut.ledgerKeys.length || record(raw.ledger?.fields)), cut.id);
    check(fields(external, ['name','identity','memories']) && text(external.name) && text(external.identity) &&
      Array.isArray(seats) && (total += seats.length + 1) <= 64 && ids(seats.map(s => s?.id)), `${cut.id}.seats`);
    check(Array.isArray(relations) && relations.every(pair => Array.isArray(pair) && pair.length === 2 && ids(pair) &&
      pair.every(key => Object.hasOwn(positions, key))), `${cut.id}.relations`);
    for (const loc of cut.locationIds) possibleImages.add(loc);
    for (const seat of [external, ...seats]) {
      if (seat !== external) check(fields(seat, ['id','recognizedBy','memories']) &&
        (seat.recognizedBy === undefined || ids(seat.recognizedBy)), `${cut.id}.recognizedBy`);
      check(seat.memories === undefined || (Array.isArray(seat.memories) && seat.memories.every(m =>
        fields(m, ['kind','source','text','at']) && text(m.source) && text(m.text))), `${cut.id}.memories`);
      // The materializer compiles a fresh, declaration-free slice. It owns time, visibility and relation checks.
      materializeWorkAnchor(source, bound, { anchorId: cut.id, actorId: seat.id ?? null });
    }
  }
  check(plan.imageIds === undefined || (ids(plan.imageIds) && plan.imageIds.every(key => possibleImages.has(key))), 'imageIds');
}
