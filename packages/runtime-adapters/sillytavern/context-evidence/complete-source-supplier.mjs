import { readFile } from 'node:fs/promises';
import { projectStNativePackingEvidence } from './source-recipe.mjs';
export const ST_PACKING_TARGETS = Object.freeze({
    openai: 'product/resources/text-runtime-fixed/sillytavern/default/resources/0022.js',
    promptManager: 'product/runtime/sillytavern/public/scripts/PromptManager.js',
    manifest: 'product/resources/text-runtime-fixed/sillytavern/default/manifest.json',
    runtime: 'product/resources/text-runtime-fixed/sillytavern/default/context-evidence/native-packing-context.mjs',
});
/** Build-only supplier. Caller supplies its complete current bodies; no canonical/runtime write. */
export async function supplyStNativePackingEvidence({ enabled = false, currentSources } = {}) {
    if (enabled !== true) return Object.freeze({ contract:'st-native-packing-source-supply@1',sources:new Map(),before:new Map(),
        sourceInstalled:false,capabilityEnabled:false,requiresConstructorContext:true });
    if (!(currentSources instanceof Map)) throw new TypeError('ST_PACKING_CURRENT_SOURCES_REQUIRED');
    const before = new Map();
    for (const name of ['openai','promptManager','manifest']) {
        const target=ST_PACKING_TARGETS[name],value=currentSources.get(target);
        if (typeof value!=='string' && !Buffer.isBuffer(value)) throw new TypeError('ST_PACKING_SOURCE_MISSING:'+target);
        before.set(target,typeof value==='string'?value:value.toString('utf8'));
    }
    const manifest=JSON.parse(before.get(ST_PACKING_TARGETS.manifest));
    const openai=manifest.inventory?.find(item=>item.url==='/scripts/openai.js');
    if (!openai || openai.file!=='resources/0022.js' || openai.bytes!==Buffer.byteLength(before.get(ST_PACKING_TARGETS.openai)))
        throw new Error('ST_PACKING_MANIFEST_OPENAI_DRIFT');
    const url='/scripts/context-evidence/native-packing-context.mjs';
    if (manifest.inventory.some(item=>item.url===url) || currentSources.has(ST_PACKING_TARGETS.runtime))
        throw new Error('ST_PACKING_RUNTIME_ALREADY_SUPPLIED');
    const projected=projectStNativePackingEvidence({enabled:true,openaiBody:before.get(ST_PACKING_TARGETS.openai),
        promptManagerBody:before.get(ST_PACKING_TARGETS.promptManager),moduleSpecifier:url});
    const runtime=await readFile(new URL('./native-packing-context.mjs',import.meta.url),'utf8');
    openai.bytes=Buffer.byteLength(projected.openaiBody);
    manifest.inventory.push({url,scope:'asset',noQuery:false,status:200,headers:{...openai.headers},
        file:'context-evidence/native-packing-context.mjs',bytes:Buffer.byteLength(runtime)});
    const sources=new Map([[ST_PACKING_TARGETS.openai,projected.openaiBody],[ST_PACKING_TARGETS.promptManager,projected.promptManagerBody],
        [ST_PACKING_TARGETS.runtime,runtime],[ST_PACKING_TARGETS.manifest,JSON.stringify(manifest,null,2)+'\n']]);
    return Object.freeze({contract:'st-native-packing-source-supply@1',sources,before,edits:projected.edits,
        sourceInstalled:false,capabilityEnabled:false,requiresConstructorContext:true,
        dependencyEdges:[{from:ST_PACKING_TARGETS.openai,url,to:ST_PACKING_TARGETS.runtime},
            {from:ST_PACKING_TARGETS.promptManager,url,to:ST_PACKING_TARGETS.runtime}],
        externalInputs:['same-request original generation owner context','saved source identity/recordRef resolver if available'],
        finalTransportMapping:'unknown',summarySourceMapping:'unknown'});
}
