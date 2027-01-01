import { PUBLIC_SPEECH_ATTRIBUTION, validatePublicSpeakers } from './public-speech-attribution.mjs';
const fail = () => { throw Object.assign(new Error('loaded package public speech identity invalid'), { code: 'PUBLIC_SPEECH_PACKAGE_INVALID' }); };

/** Opt-in only; read package-captured bytes, never a mutable disk content path. */
export function readLoadedPublicSpeakers(session) {
  const pkg = session?.pkg;
  if (!pkg || pkg.manifest?.id !== session.packageId || pkg.digest !== session.packageDigest) fail();
  const snapshot = pkg.snapshot;
  if (!snapshot || snapshot.digest !== session.packageDigest || !(snapshot.files instanceof Map)) fail();
  const read = name => {
    const asset = snapshot.files.get(name);
    if (!asset || !asset.bytes) fail();
    return JSON.parse(Buffer.from(asset.bytes).toString('utf8'));
  };
  const config = read('config.json');
  if (!Object.hasOwn(config, 'publicSpeechAttribution')) return undefined;
  if (config.publicSpeechAttribution !== PUBLIC_SPEECH_ATTRIBUTION || config.narrativeFormatCorrection !== 'one-reissue@1') fail();
  const content = read('content.json');
  if (content?.contract !== 'agent-study-content@1' || !Array.isArray(content.people)) fail();
  return validatePublicSpeakers(content.people.map(person => ({ id: person.id, name: person.name })));
}
