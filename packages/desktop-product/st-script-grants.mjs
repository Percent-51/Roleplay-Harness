import { parse } from '../compatibility/st-compat/vendor/acorn.mjs';
import { isDeepStrictEqual as equal } from 'node:util';
import { fields, hostError } from './batch1-02-host-support.mjs';
import { createLocalDecisions } from './local-card-consent.mjs';

// Static admission is narrower than the generic dependency report: it also
// catches local page bundles with real DOM calls, without executing any code.
function localEvent(source) {
  if (!source) return false;
  const stack = [parse(source,{ecmaVersion:'latest',sourceType:'module'})];
  let event=false,write=false;
  while (stack.length) {
    const node = stack.pop();
    if (node.type==='Identifier' && ['document','window','Blob','Worker','XMLHttpRequest'].includes(node.name)) return false;
    if (node.type==='CallExpression') {
      const name = node.callee.name ?? node.callee.property?.name;
      if (['eventOn','eventOnce'].includes(name)) event=true;
      if (['replaceVariables','updateVariablesWith'].includes(name)) write=true;
      if (name==='generate') return false;
    }
    for (const child of Object.values(node)) if (child && typeof child==='object') stack.push(child);
  }
  return event && write;
}

const UPDATE = 'script.update', GENERATE = 'script.generate';
const stale = () => hostError('ST_SCRIPT_STALE','脚本、授权或存档已变化，请重新读取');
const denied = capability => hostError(capability === GENERATE ? 'ST_SCRIPT_GENERATE_DENIED' : 'ST_SCRIPT_UPDATE_DENIED',
  '请单独确认本档脚本、使用范围和预算');

export function checkScriptDecision({card,capability,grantVersion,allow,terms}) {
  if (!card?.scope || ![UPDATE,GENERATE].includes(capability) || typeof allow !== 'boolean' ||
      !Number.isSafeInteger(grantVersion) || grantVersion < 0) throw denied(capability);
  if (!allow) { if (terms !== null) throw denied(capability); return; }
  fields(terms,['paths','historyLimit',...(capability === GENERATE ? ['modelSelection','maxTokens'] : [])]);
  if (capability === GENERATE && (!terms.modelSelection || !Number.isSafeInteger(terms.maxTokens) ||
      terms.maxTokens < 1 || terms.maxTokens > 4096)) throw denied(capability);
  const {paths,historyLimit} = terms;
  if (!Number.isSafeInteger(historyLimit) || historyLimit < 1 || historyLimit > 16 || !Array.isArray(paths) ||
      !paths.length || paths.length > 128 || new Set(paths.map(path=>JSON.stringify(path))).size !== paths.length ||
      paths.some(path=>!Array.isArray(path) || !path.length || path.length > 64 || path.some(key=>typeof key !== 'string' ||
        ['__proto__','prototype','constructor'].includes(key)))) throw denied(capability);
}

// A grant is private to the trusted host. The session gets only the minimum
// projection and cannot select the provider, budget, or writable paths.
export function createScriptGrants({file,approve,readModel,generate}) {
  const storage = createLocalDecisions(file);
  let tail = Promise.resolve();
  function serial(operation) {
    const task = tail.then(operation);
    tail = task.catch(()=>{});
    return task;
  }
  function bind({scope,compiled,identity,session}) {
    const scripts = compiled.card.data.extensions?.tavern_helper?.scripts ?? [];
    const entries = new Map();
    for (const wrapper of scripts) {
      const row = wrapper.value ?? wrapper;
      entries.set(row.id,entries.has(row.id) ? null : row.content);
    }
    const reports = compiled.pendingRuntime?.scriptDiagnostics ?? [];
    const eligible = reports.filter(r => r.enabled && typeof r.scriptId === 'string' && r.scriptId.trim() &&
      r.scriptId.length <= 256 &&
      r.dependencies.includes('event') && r.dependencies.includes('variables.write') && !r.embeddedHints.length &&
      r.bytes <= 1048576 && !r.blockers.some(b=>['remote-loader','module-unsupported','unparsed'].includes(b)) &&
      localEvent(entries.get(r.scriptId)));
    const read = async () => {
      if (!eligible.length) return {scripts:[],modelSelection:null};
      const {digest:bookDigest,sourceVersion,cardRevision,definitionRevision,worldbookRevision} = await identity();
      const rows = await storage.read() ?? [];
      const modelSelection = eligible.some(r=>r.dependencies.includes('model')) ? await readModel() : null;
      const scripts = eligible.map(({scriptId,digest,dependencies})=>{
        const card = {scope,cardRevision,sourceVersion,definitionRevision,worldbookRevision,bookDigest,
          cardVersion:compiled.card.data.character_version ?? '',scriptId,digest,version:1};
        const requiresModel = dependencies.includes('model');
        function decision(capability) {
          const row = rows.find(r=>r.capability===capability && equal(r.card.scope,scope) && r.card.scriptId===scriptId);
          const grantVersion = row?.grantVersion ?? 0;
          if (capability===GENERATE && !requiresModel) return {state:'unsupported',grantVersion};
          if (!row || !equal(row.card,card)) return {state:'needsApproval',grantVersion};
          if (!row.allow) return {state:'denied',grantVersion};
          if (capability===GENERATE && !equal(modelSelection,row.terms.modelSelection)) return {state:'needsApproval',grantVersion};
          return {state:'allowed',grantVersion,terms:row.terms};
        }
        const update = decision(UPDATE), generate = decision(GENERATE);
        if (update.terms && generate.terms && (!equal(update.terms.paths,generate.terms.paths) ||
            update.terms.historyLimit!==generate.terms.historyLimit)) generate.state='needsApproval';
        return {card,requiresModel,update,generate};
      });
      return {scripts,modelSelection};
    };
    async function decide(input) {
      const {card,capability,allow,grantVersion,terms,confirmation} = input;
      checkScriptDecision(input);
      if (!approve({kind:'st-script',card,capability,allow,grantVersion,terms,confirmation})) throw denied(capability);
      return serial(async()=>{
        const {scripts,modelSelection} = await read();
        const script = scripts.find(s=>equal(s.card,card));
        if (!script || (capability===UPDATE ? script.update : script.generate).grantVersion!==grantVersion) throw stale();
        if (capability===GENERATE && (!script.requiresModel || allow && (!modelSelection || !equal(terms.modelSelection,modelSelection))))
          throw denied(capability);
        if (allow) {
          const {state} = session().readSnapshot();
          for (const path of terms.paths) {
            let value = state;
            for (const key of path) {
              if (!value || typeof value!=='object' || Array.isArray(value) || !Object.hasOwn(value,key)) throw denied(capability);
              value = value[key];
            }
            if (value !== null && typeof value==='object') throw denied(capability);
          }
        }
        session().cancelScriptUpdate();
        await storage.change((rows=[])=>{
          const value = [];
          for (const row of rows) {
            if (row.capability===capability && equal(row.card.scope,scope)) {
              if (row.card.scriptId===card.scriptId) continue;
              if (allow && capability===UPDATE && row.allow) {
                value.push({...row,allow:false,grantVersion:row.grantVersion+1,terms:null}); continue;
              }
            }
            value.push(row);
          }
          value.push({card,capability,allow,grantVersion:grantVersion+1,terms});
          return {value};
        });
        return read();
      });
    }
    async function updater() {
      if (!eligible.length) return;
      const {scripts} = await read();
      const selected = scripts.find(s=>s.update.state==='allowed') ?? scripts[0];
      const {card} = selected;
      const current = async () => (await read()).scripts.find(s=>equal(s.card,card));
      const issued = new Map();
      const authorize = async binding => {
        if (!equal(scope,binding.scope) || !['version','scriptId','digest','cardVersion','definitionRevision','worldbookRevision']
            .every(k=>binding[k]===card[k])) return null;
        const script = await current();
        const grant = binding.capability===UPDATE ? script?.update : binding.capability===GENERATE ? script?.generate : null;
        if (grant?.state!=='allowed') return null;
        issued.set(binding.capability,{operationId:binding.operationId,grant});
        return {grantVersion:String(grant.grantVersion),...(binding.capability===UPDATE && grant.terms)};
      };
      // Each verify() re-reads the grants. Path checks use that operation's
      // projection, not a separate full worldbook reload for each leaf.
      return {scriptId:card.scriptId,authorize,generateTimeoutMs:15000,
        matches:target=>equal(card,target),
        access({capability,operationId,path,scriptId}) {
          const action = capability==='state.edit' ? UPDATE : capability==='model.generate' ? GENERATE : capability;
          const row = issued.get(action);
          return scriptId===card.scriptId && !!row && row.operationId===operationId &&
            (capability!=='state.edit' || row.grant.terms.paths.some(p=>equal(p,path)));
        },
        async generateRaw({ordered_prompts,signal}) {
          const script = await current();
          if (script?.update.state!=='allowed' || script.generate.state!=='allowed') throw denied(GENERATE);
          signal.throwIfAborted();
          const {modelSelection,maxTokens} = script.generate.terms;
          return generate({messages:ordered_prompts,modelSelection,maxTokens,signal});
        }};
    }
    return {read,decide,updater,serial,async states(){
      if (!eligible.length) return {};
      // A replaced card invalidates both grants, not the player's saved text.
      let scripts;
      try { ({scripts} = await read()); }
      catch (error) {
        if (error.code==='ST_ROLL_POOL_STALE') return {};
        throw error;
      }
      const selected = scripts.find(s=>s.update.state==='allowed') ?? scripts[0];
      return {events:selected.update.state,generate:selected.generate.state};
    }};
  }
  return {bind};
}
