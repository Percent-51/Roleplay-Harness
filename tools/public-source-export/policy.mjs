// SPDX-License-Identifier: AGPL-3.0
// The test entry points are also the distribution list. Never sweep the development test archive.
export const suites = [
  'tests/compatibility/st-core-request-options.test.mjs',
  'tests/agent-tavern-runtime/engine.test.mjs',
  'tests/cooperative-rp-runtime/team-engine-v1.test.mjs',
  'tests/memory-service/v2-engine.test.mjs',
  'tests/archive-transfer/native-session.test.mjs',
  'tests/archive-transfer/session.test.mjs',
  'tests/desktop-product/lw-public-shelf.test.mjs',
];
// In Node 24 the permission model disables fsyncSync even for an approved temp directory.
export const needsFsync = new Set(['tests/agent-tavern-runtime/engine.test.mjs', 'tests/archive-transfer/native-session.test.mjs', 'tests/archive-transfer/session.test.mjs']);
const tests = new Set([...suites, 'tests/agent-tavern-runtime/helpers.mjs', 'tests/memory-service/v2-test-host.mjs',
  'tests/media-plugins/raster-fixtures.mjs']);
const roots = new Set(['LICENSE', 'NOTICE', 'NOTICE.md', 'COPYING', 'README.md', 'package.json', '.gitignore']);
const product = new Set(['packages', 'tools', 'scripts', 'src', 'schemas', 'adapters', 'templates', 'rph',
  'client-v3', 'harness-v1', 'integration-v3']);
const documents = new Set(['third-party-licenses.md', 'st-selected-worldbook.md', 'general-conversion-reuse-contract.md',
  'roleplay-harness-positioning-20261113.md', 'public-agpl-runtime-contract-20261215.md',
  'MODEL-PORTS-CONTRACT.md', 'agent-tavern-architecture.md', 'cooperative-rp-runtime-v1.md',
  'social-chat-runtime-architecture.md', 'adr-lw-nextgen-creation-and-stage-architecture.md']);
const notices = [
  'agent-tavern-runtime/dsh-runtime', 'agent-tavern-runtime/vendor', 'compatibility/st-compat/vendor/cica-injections',
  'compatibility/st-compat/vendor/ejs-sandbox', 'compatibility/st-compat/vendor/helper-globals', 'compatibility/st-compat/worldbook',
  'context-insight-plugin', 'cooperative-rp-runtime/dsh-runtime', 'dsh-harness', 'dsh-storage/vendor/deepseek-harness',
  'lw-trainer-plugin', 'mobile-android/full-app/vendor', 'mobile-android/probe/vendor', 'runtime-adapters/dsh-tavern',
  'runtime-adapters/sillytavern', 'social-chat-runtime/vendor/deepseek-harness',
];
export const agplTexts = new Set(['LICENSE', 'packages/compatibility/st-compat/worldbook/LICENSE.upstream']);
export const legalPaths = [...agplTexts, 'docs/third-party-licenses.md', 'adapters/rph-v3/model-backend/THIRD_PARTY_NOTICES.md',
  ...notices.map(dir => 'packages/' + dir + '/NOTICE.md'),
  'packages/compatibility/st-compat/mvu-protocol-NOTICE.md', 'packages/runtime-adapters/rph/THIRD-PARTY-NOTICES.md',
  'packages/work-carrier/THIRD-PARTY-NOTICES.md'];

// The public product uses the three current runtimes, not earlier browser prototypes,
// development launchers, generated client mirrors or workstation-bound replay fixtures.
// Development-only import fixture and retired phone/document graph. The creator
// consumes the current workshop, selection renderer, grants and frame bridge directly.
const retiredClientFiles = new Set([
  'od-source-index.html',
  'cooperative-work-ui.original-program11.browser.mjs',
  'cooperative-work-ui-document.midterm-program11.mjs',
  'yunyang-composed-browser.product-0.1.mjs',
  'yunyang-composed-controller.product-0.1.mjs',
  'yunyang-composed-data.product-0.1.mjs',
  'yunyang-original-phone.product-0.1-composed.mjs',
  'yunyang-program-ui.original.mjs',
  'yunyang-program11-original-assets.mjs',
  'yunyang-program11-original-ui.mjs',
  'yunyang-public-ui-controller.midterm-program11.mjs',
].map(name => 'packages/client/runtime-shell/' + name));
const retired = [
  // Historical extraction tools and their restricted generated source, not the draft API or ST implementation.
  /^packages\/runtime-adapters\/native-editing\/card-collection-entry\/(?:build-source\.mjs|rph-original\.mjs|README\.md)$/,
  /^(?:client-v3|integration-v3|adapters\/rph-v3|packages\/runtime-adapters\/rph)\//,
  /^adapters\/(?:doomsday|parasite)-adapter\.mjs$/,
  /^packages\/memory-service\/rph(?:-|\.)/,
  /^packages\/runtime-adapters\/(?:native-editing\/(?:operations\/rph\/|rph-owner\.)|pinned-document-operations\/)/,
  /^packages\/runtime-adapters\/dsh-tavern\/creator-(?:native-lore-assembly|rph-lore-source)\.candidate\.mjs$/,
  /^packages\/client\/creator-panel\/(?:lib\/[^/]+\.(?:js|json)$|application-entry\.patch\.yml$|product-host-model-bundle\/)/,
  /^packages\/client\/creator-panel\/src\/host\/(?!workshop-|cooperative-author-|work-cover-|bounded-project-io\.|vendor\/|cumulative-display\/cumulative-(?:panel|final-browser)\.)/,
  /^scripts\/(?:ag-template-|agent-study-|rph-(?:browser|installed|runtime)-|build-rph-runtime-|.*-demo\.|.*-20\d{6}\.|author-play-browser\.|build-step1q-deployment-|multi-runtime-client\.|unified-play-launcher\.|check-st-ejs-original-cards\.)/,
  // Consumers of the retired snapshot suppliers and of the pre-0.2 instance host.
  /^adapters\/sillytavern\/(?:package-input|source|worldbook-preview)\.mjs$/,
  /^packages\/client\/creator-panel\/(?:(?:clean-0\.1|cooperative-runtime|multi-runtime|product|unified-runtime)-host(?:\.candidate)?|installation\/fixed-display-(?:condition|router)-entry)\.mjs$/,
  /^packages\/cooperative-rp-runtime\/installation\/(?:build-)?fixed-work-source\.mjs$/,
  /^packages\/desktop-product\/(?:entry|installation\/assemble-installed-product-source|installed-runtime-layout|public-instance-provider)\.mjs$/,
  /^packages\/desktop-release\/browser-storage-realm\/integration-(?:host|runtime)\.mjs$/,
  /^packages\/harness-v1\/agent-study\/(?:compat-|native-world-materials|native-state-|programs\/compat-|template-)/,
  /^packages\/runtime-adapters\/dsh-tavern\/creator-native-lore-project\.candidate\.mjs$/,
  /^packages\/runtime-adapters\/native-editing\/(?:index|operations\/(?:build-from-snapshots|build-supplier|regex-supplier)|st-chat-integration\/(?:parent-connector|service-factory))\.mjs$/,
  /^packages\/runtime-adapters\/sillytavern\/memory-native-r3\/st-memory-controlled-(?:binding|entry)\.candidate\.mjs$/,
  /^packages\/memory-service\/sillytavern\/chapter-preparation\.candidate\.mjs$/,
  /^packages\/work-carrier\/iframe\/(?:action-source-consumer|candidate|host-rpc-adapter|iframe-host-service|message-bridge)\.mjs$/,
  /^scripts\/(?:c03-|compat-saved-session\.|creator-motive-|creator-native-template-input\.|creator-project-resource-audit\.|creator-version-approval\.|install-rph-runtime\.|offline-play-|template-.*-workflow\.|template-saved-session\.|template-draft-workspace\.)/,
  /^harness-v1\/sqlite-continuation\.mjs$/,
  /^docs\/(?:unified-client-runtime-contract|guides\/opendesign-0\.1-quickstart)\.md$/,
];
const legalName = /(?:^|[-_.])(?:licen[cs]es?|notices?|copying|copyright|attributions?)(?:[-_.]|$)/i;

export function exclusion(path) {
  const parts = path.split('/'), root = parts[0], name = parts.at(-1);
  if (roots.has(path)) return null;
  // The original world fixture is loaded by secret-house-index.mjs. Keep it subject to both audits.
  if (path === 'rph/worlds/secret-house.json') return null;
  if (parts.some(part => /^(?:\.git|analysis|\.recovery|\.history|backups?|archives|drafts|\.local|\.work|private(?:-works)?|user-data|test-runs|saves?|saved-games|node_modules|\.yarn|\.cache|__pycache__)$/i.test(part))) return 'private-or-cache';
  if (/^(?:\.env(?:\..*)?|\.npmrc|\.netrc|id_(?:rsa|dsa|ecdsa|ed25519)|credentials?|secrets?|\.git-credentials)$/i.test(name) ||
    /\.(?:pem|key|jks|pfx|p12|keystore|kdbx)$/i.test(name) ||
    /(?:^|[-_.])(?:secrets?|credentials?|auth|passwords?|passwd|tokens?|signing|api[-_]?keys?)(?:[-_.]|$)/i.test(name) &&
      !/\.(?:[cm]?[jt]sx?|md|ps1|java|py|kt)$/i.test(name)) return 'credential-file';
  if (/\.(?:zip|gz|tar|rar|7z|apk|exe|log|tmp|bak|orig|old|map|db|sqlite3?|sqlite-wal|sqlite-shm|jsonl|ndjson|card\.json|rphx|dshcard|charx)$/i.test(name) &&
    !/^LICENSE\./.test(name)) return 'archive-or-local-data';
  if (/(?:^|\/)(?:cards|card-samples|sample-cards)\/.*\.(?:png|webp|json|ya?ml)$/i.test(path)) return 'unapproved-material';
  if (/(?:^|\/)(?:real-cards|private-cards|third-party-cards|original-cards|prototypes|vendor\/helper-4\.12\.1)(?:\/|$)/i.test(path) ||
    /^packages\/(?:works|agent-tavern-runtime\/works)\//.test(path)) return 'unapproved-material';
  // Only explicitly distributable LW examples, shared source and the first-party example with registered third-party notices.
  if (path.startsWith('packages/cooperative-rp-runtime/works/') &&
    path !== 'packages/cooperative-rp-runtime/works/apocalypse-rebirth/lwn.mjs' &&
    path !== 'packages/cooperative-rp-runtime/works/apocalypse-rebirth/lwn.md' &&
    !/^packages\/cooperative-rp-runtime\/works\/(?:packages\/(?:apocalypse\/|export-standard-packages\.mjs$)|shared\/|examples\/(?!yunyang-)|after-closing\/|minimal-start\/|harbor-night\.json$|lantern-marsh\.json$|orbital-garden\.json$|catalog\.json$)/.test(path)) return 'unapproved-material';
  if (/(?:-local-proof|-size)-\d{8}\.json$/i.test(name)) return 'development-record';
  if (/(?:^|\/)(?:evidence|reports|before-[^/]+|generated-(?:complete-)?\d{13}|generated-r\d+|[^/]+-before-[^/]+)\//i.test(path) ||
    /\.before[.-]|\.(?:backup|bak)[.-]|(?:^|[-_])(?:HANDOFF|RECEIPT|SOURCE-FROZEN|SOURCE-DIFF)(?:[-_][^.]+)?\.(?:json|txt|md)$/.test(name)) return 'development-record';
  if ((retiredClientFiles.has(path) || retired.some(rule => rule.test(path))) && !legalName.test(name) && !legalPaths.includes(path)) return 'legacy-development';
  if (root === 'tests') return tests.has(path) ? null : 'non-core-test';
  if (root === 'docs') {
    if (/^docs\/(?:brand|guides|public|user-guide-[\d.]+)\//.test(path)) return null;
    if (parts.length === 2 && (documents.has(name) || /-(?:contract|api|quickstart|guide|sdk|specification|format)(?:-v\d+)?\.md$/i.test(name))) return null;
    return 'internal-doc';
  }
  if (/^tools\/codex[-.]/.test(path)) return 'development-record';
  if (/^reference\/profiles\/[\w-]+\.mjs$/.test(path)) return null;
  if (root === 'reference' && parts.length === 2 && /\.(?:mjs|json)$/.test(name)) return null;
  if (root === 'fixtures' && parts.length === 2 && name.endsWith('.json')) return null;
  return product.has(root) ? null : 'outside-allowlist';
}
