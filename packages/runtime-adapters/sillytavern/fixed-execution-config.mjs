export const ST_FIXED_EXECUTION_CONTRACT = 'st-fixed-execution-source@1';
export const ST_FIXED_EXECUTION_PROFILE_KEYS = Object.freeze(['caption','quickReply','helperMarkdown','helperEntities','helperEventStop','helperMessageOwner','helperCharacterConfirmation','groupExecution']);
const fail = message => Object.assign(new Error(message), { code: 'ST_FIXED_EXECUTION_PROFILE' });
export function stFixedExecutionProfileFromOptions(options) {
  return Object.fromEntries(ST_FIXED_EXECUTION_PROFILE_KEYS.map(key => [key, options?.[key]?.enabled === true]));
}
export function validateStFixedExecutionProfile(profile) {
  if (!profile || typeof profile !== 'object' || Array.isArray(profile) ||
      Object.keys(profile).length !== ST_FIXED_EXECUTION_PROFILE_KEYS.length ||
      ST_FIXED_EXECUTION_PROFILE_KEYS.some(key => typeof profile[key] !== 'boolean')) throw fail('An exact fixed ST execution compile profile is required');
  if (profile.helperMessageOwner && !profile.helperEventStop) throw fail('Fixed Helper message owner requires Helper event-stop');
  if (profile.helperCharacterConfirmation && !profile.helperMessageOwner) throw fail('Fixed character confirmation requires Helper message owner');
  return Object.freeze(Object.fromEntries(ST_FIXED_EXECUTION_PROFILE_KEYS.map(key => [key, profile[key]])));
}
export function stFixedExecutionRuntimeConfig(options) {
  const profile = validateStFixedExecutionProfile(stFixedExecutionProfileFromOptions(options));
  return { contract: ST_FIXED_EXECUTION_CONTRACT, profile, helperIntegration: profile.helperMessageOwner ? {
    enabled: true, approvedWorkIds: [...options.helperMessageOwner.approvedWorkIds],
    characterConfirmation: profile.helperCharacterConfirmation, mvu: true,
    mvuSourceUrl: 'https://testingcf.jsdelivr.net/gh/MagicalAstrogy/MagVarUpdate@beta/artifact/bundle.js',
    mvuBuildPin: 'd03b7dc8a6ebf9bd611c7e2dc91f3b35462deebc',
  } : null };
}
