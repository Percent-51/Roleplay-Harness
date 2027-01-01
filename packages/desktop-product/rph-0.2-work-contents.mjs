import { describeOriginalCardContents } from '../client/runtime-shell/work-detail-contents.mjs';
import { mapCleanRoomCard } from '../compatibility/clean-room-card-mapper.mjs';

export function missingWorkContents(message) {
  return { characters: null, worldbook: null, regex: null, variables: null, scriptDetected: null, missingOpening: null,
    rules: null, facts: null, missing: [message] };
}
export function describeLivingWorkContents(work, workPrograms) {
  const variables = (work.gauges?.length ?? 0) + (Array.isArray(work.flags) ? work.flags.length : Object.keys(work.flags ?? {}).length);
  return { characters: work.characters.length, worldbook: 0, regex: 0, variables,
    rules: work.principles.length + (work.rules?.length ?? 0), facts: work.facts.length,
    scriptDetected: Boolean(workPrograms), missingOpening: !(work.initial.playerOpening ?? work.initial.summary)?.trim(), missing: [] };
}
export function describeAgentWorkContents(pack) {
  return { characters: pack.characters.length, worldbook: pack.stCompatibility?.worldbook.entries.length ?? pack.worldbook.length,
    regex: pack.displayRules.length, variables: Object.keys(pack.stateSchema).length,
    rules: pack.rules.length, facts: pack.worldbook.length,
    scriptDetected: pack.adaptation.some(row => ['custom-script', 'script'].includes(row.kind)),
    openingCount: pack.openings.length,
    missingOpening: !pack.openings.some(row => typeof row === 'string' && row.trim()), missing: [] };
}
export function describeStWorkContents(card) {
  const original = describeOriginalCardContents(card);
  const normalized = mapCleanRoomCard({ input: card }).card;
  const mapped = describeOriginalCardContents(normalized);
  // Match the shell's single-player indices, including blank alternate positions.
  const { first_mes, alternate_greetings } = normalized.data;
  return { ...original, variables: mapped.variables, scriptDetected: original.scriptDetected || mapped.scriptDetected,
    openingCount: (first_mes ? 1 : 0) + alternate_greetings.length,
    missingOpening: !first_mes?.trim() && !alternate_greetings.some(text => text.trim()), missing: [] };
}

export function openingDetails({ openingCount, ...contents }) {
  return { contents, openingCount,
    openings: Array.from({ length: openingCount }, (_, i) => ({ label: '开场白 ' + (i + 1) })) };
}
