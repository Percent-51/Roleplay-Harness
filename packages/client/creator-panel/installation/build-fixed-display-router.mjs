import { readFile, readdir, stat } from 'node:fs/promises';
import { resolve, relative, dirname, isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { builtinModules } from 'node:module';
import { createHash } from 'node:crypto';
import { projectFixedDisplayModuleImports } from './fixed-display-module-projection.mjs';
import { inspectFixedDisplaySourceGraph } from './fixed-display-source-graph.mjs';
import { projectInstalledDisplayBridge, INSTALLED_DISPLAY_BUNDLE_TARGET_CONTRACT } from './installed-display-bundle-targets.mjs';
import { projectNormalFixedDisplayVmFactory } from './normal-fixed-display-vm-projection.mjs';
import { createPortableEvidenceCoordinates, projectPortableEvidenceRows, projectEvidencePinReferences } from './fixed-display-portable-evidence.mjs';
import { projectFixedDisplayIndexedReader } from './fixed-display-indexed-reader-projection.mjs';
import { selectNormalVmSourceInputs } from './fixed-display-vm-source-input.mjs';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const installation = 'packages/client/creator-panel/installation';
const resourcePrefix = `${installation}/fixed-display-resources/router`;
const readerPath = resolve(root, installation, 'fixed-display-evidence-reader.mjs');
const indexPath = resolve(root, installation, 'fixed-display-resource-index.mjs');
const policyLoaderPath = resolve(root, installation, 'fixed-display-policy-loader.mjs');
const providerPath = resolve(root, 'packages/client/creator-panel/src/host/assignment-player-state-provider.mjs');
const currentPolicyPath = resolve(root, 'analysis/harness-v3-delivery/renewal-20261114/main-renewal-1745/solo-successor-r1-1402/policy/validate-proposal.mjs');
const policyBase='analysis/harness-v3-delivery/renewal-20261114/compat';
const fixedRuntimeImports=new Map([
 [resolve(root,'packages/client/creator-panel/src/host/c01-author-player-binding.mjs'),'packages/client/creator-panel/src/host/host-session-service.mjs'],
 [resolve(root,'packages/client/creator-panel/src/host/c01-derived-product-binding.mjs'),'scripts/ag-template-full-play-admission.mjs'],
]);
const policyRules=new Map([
  [resolve(root,policyBase,'visibility-current-candidate/validate-proposal.mjs'),{
    'pathToFileURL(migrationPath).href':`${policyBase}/visibility-current-candidate/migration.mjs`,
    'pathToFileURL(PATHS.oldValidator).href':'analysis/harness-v3-delivery/n1100-compat/c01-player-visibility-target-binding-repair-0451/validate-proposal.mjs'}],
  [resolve(root,policyBase,'visibility-protocol-correction/validate-proposal.mjs'),{
    "pathToFileURL(path.join(PARENT,'validate-proposal.mjs')).href":`${policyBase}/visibility-current-candidate/validate-proposal.mjs`,
    "pathToFileURL(path.join(PARENT,'migration.mjs')).href":`${policyBase}/visibility-current-candidate/migration.mjs`}],
  [resolve(root,policyBase,'visibility-protocol-correction/r3/validate-proposal.mjs'),{
    'pathToFileURL(PARENT_VALIDATOR).href':`${policyBase}/visibility-protocol-correction/validate-proposal.mjs`}],
]);
export const FIXED_DISPLAY_ROUTER_TARGET = `${installation}/fixed-display-router.bundle.mjs`;
const fail = message => { throw Object.assign(new Error(message), { code: 'C01_FIXED_DISPLAY_ROUTER_BUILD' }); };

/** Fixed-source bundle; the two original user execution loaders are preserved and explicitly reported. */
export async function buildFixedDisplayRouterSource({ esbuild, typescript: ts, normalVmExecution = false, normalVmSourceInputs, normalDeploymentInput, indexedFixedResources = false }, { readSource = readFile } = {}) {
  if (esbuild?.version !== '0.28.2' || !ts?.createSourceFile) fail('须原esbuild0.28.2与TS AST。');
  if (typeof normalVmExecution !== 'boolean') fail('normalVmExecution须boolean。');
  if (normalVmSourceInputs !== undefined && !normalVmExecution) fail('normalVmSourceInputs仅用于显式normal VM构建。');
  if (typeof indexedFixedResources !== 'boolean') fail('indexedFixedResources须boolean。');
  if (indexedFixedResources && (!normalDeploymentInput || !Array.isArray(normalDeploymentInput.resources))) fail('索引须完整normalDeploymentInput原资源输入。');
  if (indexedFixedResources && ['checkpointReaderMappingSource', 'checkpointSourceStrings', 'checkpointDeploymentRows']
    .some(key => Object.hasOwn(normalDeploymentInput, key))) fail('索引须本次真实编译，不能采用checkpoint映射、槽位或部署pin。');
  const buildSourceClosure = [];
  let readerProjection;
  if (indexedFixedResources) {
    for (const name of ['build-fixed-display-router.mjs', 'fixed-display-evidence-reader.mjs', 'fixed-display-resource-index.mjs', 'fixed-display-indexed-reader-projection.mjs']) {
      const path = `${installation}/${name}`, source = await readFile(resolve(root, path), 'utf8');
      buildSourceClosure.push({ path, source, bytes: Buffer.byteLength(source) });
    }
    readerProjection = projectFixedDisplayIndexedReader(buildSourceClosure.find(row => row.path.endsWith('/fixed-display-evidence-reader.mjs')).source,
      { typescript: ts, indexedFixedResources: true });
  }
  const normalVmSources = [];
  const selectedVmSources = normalVmSourceInputs === undefined ? undefined
    : await selectNormalVmSourceInputs(normalVmSourceInputs, { root, typescript: ts, readSource });
  const readBuildSource = async (file, encoding) => {
    const source = selectedVmSources?.sourceFor(file);
    return source === undefined ? readSource(file, encoding) : encoding === 'utf8' ? source : Buffer.from(source);
  };
  if (selectedVmSources) normalVmSources.push(...selectedVmSources.rows);
  else if (normalVmExecution) {
    const frozen = JSON.parse(await readFile(resolve(root, '.local/code-snapshot-vm-20261124/SOURCE-FREEZE.json'), 'utf8'));
    for (const path of ['harness-v1/code-snapshot.mjs', 'harness-v1/loader.mjs', 'packages/work-carrier/loader.mjs', 'harness-v1/code-snapshot-vm.mjs']) {
      const record = frozen.files.find(row => row.path === path);
      if (!record?.after) fail('第176完整source缺失：' + path);
      const source = await readFile(resolve(root, path), 'utf8');
      if (source !== await readFile(resolve(root, record.after), 'utf8') || Buffer.byteLength(source) !== record.bytes) fail('第176 source漂移：' + path);
      normalVmSources.push({ path, source, bytes: record.bytes });
    }
  }
  const graph = await inspectFixedDisplaySourceGraph({ typescript: ts,
    ...(selectedVmSources ? { readSource: readBuildSource } : {}) });
  const coordinateRoots = [
    ['product-source', root], ['desktop-source', resolve(root, '..', 'dsh-builds', 'rc2-ddac9676')],
    ['creator-source', resolve(root, '..', 'dsh-product')],
  ];
  const coordinates = normalDeploymentInput && createPortableEvidenceCoordinates(coordinateRoots,
    [...normalDeploymentInput.resources.filter(row => row.original && !coordinateRoots.some(([, base]) => {
      const rel = relative(resolve(base), resolve(row.original)); return !rel.startsWith('..') && !isAbsolute(rel);
    })).map(row => row.original), ...(normalDeploymentInput.sourceStrings ?? []).filter(value => {
      const file = value.startsWith('file:') ? fileURLToPath(value) : value;
      return !coordinateRoots.some(([, base]) => { const rel = relative(resolve(base), resolve(file)); return !rel.startsWith('..') && !isAbsolute(rel); });
    })]);
  if (selectedVmSources && normalDeploymentInput) {
    for (const row of normalDeploymentInput.resources) {
      const selected = row.original && selectedVmSources.sourceFor(row.original);
      if (selected !== undefined && !Buffer.from(row.source).equals(Buffer.from(selected))) fail('normal VM部署资源与所选原始source不符：' + row.original);
    }
  }
  const deploymentRows = normalDeploymentInput && projectPortableEvidenceRows(normalDeploymentInput.resources
    .filter(row => row.original).map(row => ({ ...row, source: Buffer.from(row.source) })), coordinates, ts);
  const deploymentByOriginal = new Map(deploymentRows?.map(row => [resolve(row.original), row]) ?? []);
  const deploySource = (source, file) => normalDeploymentInput ? projectEvidencePinReferences(source, file, deploymentRows, ts) : source;
  const sourceStrings = [], projections = [], importedSources = new Set(), evidenceSeeds = new Set();
  const stringIndex = value => { let index = sourceStrings.indexOf(value); if (index < 0) { index = sourceStrings.length; sourceStrings.push(value); } return index; };
  const isSourceLiteral = value => /^(?:[A-Za-z]:[\\/]|file:\/\/\/)/u.test(value);
  const readerSpecifier = path => { const value = relative(dirname(path), readerPath).replaceAll('\\', '/'); return value.startsWith('.') ? value : `./${value}`; };
  const result = await esbuild.build({ absWorkingDir: root, entryPoints: [resolve(root, installation, 'fixed-display-router-entry.mjs')],
    outfile: FIXED_DISPLAY_ROUTER_TARGET, bundle: true, write: false, format: 'esm', platform: 'node', target: 'node24', metafile: true, legalComments: 'eof',
    banner: { js: "import {createRequire as fixedDisplayRequire} from 'node:module'; const require=fixedDisplayRequire(import.meta.url);" },
    plugins: [{ name: 'fixed-display-router', setup(build) {
      build.onResolve({ filter: /.*/ }, args => builtinModules.includes(args.path) ? { path: args.path.startsWith('node:') ? args.path : `node:${args.path}`, external: true } : undefined);
      build.onResolve({ filter: /^file:\/\// }, args => ({ path: fileURLToPath(args.path) }));
      build.onLoad({ filter: /css-tree[\\/]lib[\\/](?:data|data-patch|version)\.js$/ }, async args => {
        const source = await readFile(args.path, 'utf8');
        const ast = ts.createSourceFile(args.path, source, ts.ScriptTarget.Latest, true), edits = [];
        function walk(node) {
          if (ts.isVariableStatement(node) && node.declarationList.declarations.some(declaration => ts.isIdentifier(declaration.name) && declaration.name.text === 'require'))
            edits.push({ start: node.getStart(ast), end: node.end, after: '' });
          ts.forEachChild(node, walk);
        }
        walk(ast);
        if (edits.length !== 1) fail('原css-tree createRequire接缝必须唯一。');
        let projected = source;
        for (const edit of edits.sort((a, b) => b.start - a.start)) projected = projected.slice(0, edit.start) + edit.after + projected.slice(edit.end);
        projections.push({ path: relative(root, args.path).replaceAll('\\', '/'), kind: 'fixed-parser-json-imports', edits: edits.map(edit => ({...edit,before:source.slice(edit.start,edit.end)})) });
        return { contents: projected, loader: 'js', resolveDir: dirname(args.path) };
      });
      build.onLoad({ filter: /\.(?:mjs|js)$/ }, async args => {
        if (indexedFixedResources && resolve(args.path) === readerPath) {
          projections.push({ path: `${installation}/fixed-display-evidence-reader.mjs`, kind: 'normal-fixed-resource-index', ...readerProjection });
          return { contents: readerProjection.source, loader: 'js', resolveDir: dirname(args.path) };
        }
        if (indexedFixedResources && resolve(args.path) === indexPath) {
          return { contents: buildSourceClosure.find(row => row.path === `${installation}/fixed-display-resource-index.mjs`).source,
            loader: 'js', resolveDir: dirname(args.path) };
        }
        if (resolve(args.path) === readerPath || resolve(args.path) === resolve(root, installation, 'fixed-display-portable-evidence.mjs') || /node_modules[\\/]/u.test(args.path)) return undefined;
        importedSources.add(resolve(args.path));
        const original = await readBuildSource(args.path, 'utf8');
        let selected = deploySource(original, args.path);
        if (normalVmExecution && resolve(args.path) === resolve(root, 'harness-v1/code-snapshot.mjs')) {
          const vmProjection = projectNormalFixedDisplayVmFactory(selected, { typescript: ts });
          selected = vmProjection.source;
          projections.push({ path: 'harness-v1/code-snapshot.mjs', kind: 'normal-vm-default', ...vmProjection });
        }
        const fixed = projectFixedDisplayModuleImports(selected, { path: args.path, typescript: ts });
        if (fixed.edits.length) projections.push({ path: relative(root, args.path).replaceAll('\\', '/'), kind: 'fixed-imports', edits: fixed.edits });
        let source = fixed.source;
        const runtimeAst=ts.createSourceFile(args.path,source,ts.ScriptTarget.Latest,true),runtimeEdits=[];
        const runtimeTarget=fixedRuntimeImports.get(resolve(args.path));
        if(runtimeTarget){const originalUrl=pathToFileURL(resolve(root,runtimeTarget)).href;function walkRuntime(node){if(ts.isCallExpression(node)&&node.expression.kind===ts.SyntaxKind.ImportKeyword&&ts.isStringLiteralLike(node.arguments[0])&&node.arguments[0].text===originalUrl){const spec=relative(dirname(args.path),resolve(root,runtimeTarget)).replaceAll('\\','/');runtimeEdits.push({start:node.arguments[0].getStart(runtimeAst),end:node.arguments[0].end,before:node.arguments[0].getText(runtimeAst),after:JSON.stringify(spec.startsWith('.')?spec:'./'+spec),target:runtimeTarget});}ts.forEachChild(node,walkRuntime);}walkRuntime(runtimeAst);if(runtimeEdits.length!==1)fail('原固定runtime fileURL须唯一准确命中。');for(const edit of runtimeEdits)source=source.slice(0,edit.start)+edit.after+source.slice(edit.end);projections.push({path:relative(root,args.path).replaceAll('\\','/'),kind:'fixed-runtime-literal-import',edits:runtimeEdits});}
        const ast0 = ts.createSourceFile(args.path, source, ts.ScriptTarget.Latest, true), executionEdits = [];
        function execution(node) {
          if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
            const expression = node.arguments[0].getText(ast0);
            if (resolve(args.path) === providerPath && expression === 'pathToFileURL(raw.validatorPath).href') {
              executionEdits.push({start:node.getStart(ast0),end:node.end,before:node.getText(ast0),after:'loadInstalledDisplayPolicyValidator({originalPath:raw.validatorPath,bytes:validatorBytes,sha256:raw.validatorSha256})'});
            } else if (resolve(args.path) === currentPolicyPath && expression === 'pathToFileURL(PIN.generator.path).href') {
              executionEdits.push({start:node.getStart(ast0),end:node.end,before:node.getText(ast0),after:`import(${JSON.stringify(relative(dirname(args.path),resolve(root,'analysis/harness-v3-delivery/renewal-20261114/compat/appearance-visibility/codex-r6/src/rebind-core.mjs')).replaceAll('\\','/'))})`});
            } else if(Object.hasOwn(policyRules.get(resolve(args.path))??{},expression)) {
              const target=policyRules.get(resolve(args.path))[expression], rel=relative(dirname(args.path),resolve(root,target)).replaceAll('\\','/');
              executionEdits.push({start:node.getStart(ast0),end:node.end,before:node.getText(ast0),after:`import(${JSON.stringify(rel.startsWith('.')?rel:'./'+rel)})`});
            }
          }
          ts.forEachChild(node,execution);
        }
        execution(ast0);
        if ([providerPath,currentPolicyPath].includes(resolve(args.path)) && executionEdits.length !== 1) fail('固定policy执行投影必须唯一。');
        if(policyRules.has(resolve(args.path))&&executionEdits.length!==Object.keys(policyRules.get(resolve(args.path))).length)fail('固定父policy执行投影漏项。');
        for (const edit of executionEdits.sort((a,b)=>b.start-a.start)) source=source.slice(0,edit.start)+edit.after+source.slice(edit.end);
        if(executionEdits.length)projections.push({path:relative(root,args.path).replaceAll('\\','/'),kind:'policy-execution',edits:executionEdits});
        if(resolve(args.path)===providerPath){const spec=relative(dirname(args.path),policyLoaderPath).replaceAll('\\','/');source=`import {loadInstalledDisplayPolicyValidator} from ${JSON.stringify(spec.startsWith('.')?spec:'./'+spec)};\n`+source;}
        if (normalDeploymentInput) {
          const deploymentAst = ts.createSourceFile(args.path, source, ts.ScriptTarget.Latest, true), deploymentEdits = [];
          function deployment(node) {
            if (ts.isFunctionDeclaration(node) && node.name?.text === 'readExact'
              && node.parameters.map(parameter => parameter.name.getText(deploymentAst)).slice(0, 3).join(',') === 'filePath,bytes,expectedSha') {
              const after = '\n({ bytes, sha256: expectedSha } = fixedDisplayDeploymentIdentity(filePath, { bytes, sha256: expectedSha }));';
              deploymentEdits.push({ start: node.body.getStart(deploymentAst) + 1, end: node.body.getStart(deploymentAst) + 1, before: '', after });
            } else if (ts.isFunctionDeclaration(node) && node.name?.text === 'readPin' && node.parameters[0]?.name.getText(deploymentAst) === 'pin') {
              const after = '\npin = { ...pin, ...fixedDisplayDeploymentIdentity(pin?.file ?? pin?.path, pin) };';
              deploymentEdits.push({ start: node.body.getStart(deploymentAst) + 1, end: node.body.getStart(deploymentAst) + 1, before: '', after });
            } else if (ts.isFunctionDeclaration(node) && node.name?.text === 'readIdentity' && node.parameters[0]?.name.getText(deploymentAst) === 'spec') {
              const after = '\nspec = { ...spec, ...fixedDisplayDeploymentIdentity(spec?.path, spec) };';
              deploymentEdits.push({ start: node.body.getStart(deploymentAst) + 1, end: node.body.getStart(deploymentAst) + 1, before: '', after });
            }
            ts.forEachChild(node, deployment);
          }
          deployment(deploymentAst);
          for (const edit of deploymentEdits.sort((a, b) => b.start - a.start)) source = source.slice(0, edit.start) + edit.after + source.slice(edit.end);
          if (deploymentEdits.length) projections.push({ path: relative(root, args.path).replaceAll('\\', '/'), kind: 'normal-deployment-read-exact', edits: deploymentEdits });
        }
        const ast = ts.createSourceFile(args.path, source, ts.ScriptTarget.Latest, true), edits = [];
        function walk(node) {
          if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier) && node.moduleSpecifier.text === 'node:fs') {
            edits.push({ start: node.moduleSpecifier.getStart(ast), end: node.moduleSpecifier.end, after: JSON.stringify(readerSpecifier(args.path)) });
            return;
          }
          if (ts.isStringLiteralLike(node) && isSourceLiteral(node.text)) {
            if (ts.isImportDeclaration(node.parent) || ts.isExportDeclaration(node.parent)) return;
            stringIndex(node.text); evidenceSeeds.add(node.text.startsWith('file:') ? fileURLToPath(node.text) : node.text);
            edits.push({ start: node.getStart(ast), end: node.end, after: `fixedDisplaySourceString(${stringIndex(node.text)})` }); return;
          }
          if (ts.isPropertyAccessExpression(node) && node.name.text === 'url' && ts.isMetaProperty(node.expression)) {
            edits.push({ start: node.getStart(ast), end: node.end, after: `fixedDisplaySourceUrl(${stringIndex(pathToFileURL(args.path).href)}).href` }); return;
          }
          ts.forEachChild(node, walk);
        }
        walk(ast);
        let projected = source;
        for (const edit of edits.sort((a, b) => b.start - a.start)) projected = projected.slice(0, edit.start) + edit.after + projected.slice(edit.end);
        if (edits.length) projections.push({ path: relative(root, args.path).replaceAll('\\', '/'), kind: 'fixed-source-addresses', edits: edits.map(edit => ({ ...edit, before: source.slice(edit.start, edit.end) })) });
        const injected = `import {fixedDisplaySourceString,fixedDisplaySourceUrl${normalDeploymentInput ? ',fixedDisplayDeploymentIdentity' : ''}} from ${JSON.stringify(readerSpecifier(args.path))};\n`;
        const lineEnd = projected.startsWith('#!') ? projected.indexOf('\n') + 1 : 0;
        return { contents: projected.slice(0, lineEnd) + injected + projected.slice(lineEnd), loader: 'js', resolveDir: dirname(args.path) };
      });
    } }] });
  if (result.outputFiles.length !== 1) fail('固定router须一个bundle。');
  if (normalDeploymentInput?.checkpointDeploymentRows) {
    const transitions = deploymentRows.map(row => {
      const old = normalDeploymentInput.checkpointDeploymentRows.find(previous => previous.path === row.path);
      return { path: row.path, audit: old?.deployment ?? row.audit, deployment: row.deployment };
    }).filter(Boolean);
    result.outputFiles[0].text = projectEvidencePinReferences(result.outputFiles[0].text, FIXED_DISPLAY_ROUTER_TARGET, transitions, ts);
    projections.push({ path: FIXED_DISPLAY_ROUTER_TARGET, kind: 'complete-deployment-pin-literal-postprojection', transitions: transitions.filter(row => row.audit.sha256 !== row.deployment.sha256) });
  }
  if (normalDeploymentInput?.checkpointReaderMappingSource) {
    const original = normalDeploymentInput.checkpointReaderMappingSource;
    const current = await readFile(readerPath, 'utf8');
    const fn = source => {
      const ast = ts.createSourceFile('reader.mjs', source, ts.ScriptTarget.Latest, true);
      const nodes = ast.statements.filter(node => ts.isFunctionDeclaration(node) && node.name?.text === 'mapped');
      if (nodes.length !== 1) fail('固定reader mapped函数须唯一。');
      return nodes[0].getText(ast);
    };
    const ast = ts.createSourceFile(FIXED_DISPLAY_ROUTER_TARGET, result.outputFiles[0].text, ts.ScriptTarget.Latest, true);
    const nodes = ast.statements.filter(node => ts.isFunctionDeclaration(node) && node.name?.text === 'mapped');
    if (nodes.length !== 1) fail('compiled mapped函数须唯一。');
    // The original compiled function differs only by esbuild's local fs/path bindings.
    const after = fn(current);
    const before = nodes[0].getText(ast);
    if (!before.includes('fixedInventory().resources.find') || !fn(original).includes('const value = fixedInventory().resources.find')) fail('原reader seam漂移。');
    result.outputFiles[0].text = result.outputFiles[0].text.slice(0, nodes[0].getStart(ast)) + after + result.outputFiles[0].text.slice(nodes[0].end);
    projections.push({ path: FIXED_DISPLAY_ROUTER_TARGET, kind: 'exact-normal-intermediate-directory-map', before, after });
    const nextAst = ts.createSourceFile(FIXED_DISPLAY_ROUTER_TARGET, result.outputFiles[0].text, ts.ScriptTarget.Latest, true);
    const originalAst = ts.createSourceFile('reader.mjs', current, ts.ScriptTarget.Latest, true);
    const assignments = [];
    function walkAssignment(node) {
      if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && node.left.getText(nextAst) === 'readdirSync') assignments.push(node.right);
      ts.forEachChild(node, walkAssignment);
    }
    walkAssignment(nextAst);
    const currentDeclarations = originalAst.statements.flatMap(node => ts.isVariableStatement(node) ? [...node.declarationList.declarations] : [])
      .filter(node => node.name.getText(originalAst) === 'readdirSync');
    if (assignments.length !== 1 || currentDeclarations.length !== 1) fail('固定reader readdir接缝须唯一。');
    const oldExpression = assignments[0].getText(nextAst), newExpression = currentDeclarations[0].initializer.getText(originalAst);
    result.outputFiles[0].text = result.outputFiles[0].text.slice(0, assignments[0].getStart(nextAst)) + newExpression + result.outputFiles[0].text.slice(assignments[0].end);
    projections.push({ path: FIXED_DISPLAY_ROUTER_TARGET, kind: 'exact-normal-inventory-directory-enumeration', before: oldExpression, after: newExpression });
  }

  // Only exact module-exported pin inventories and their fixed JSON source references are admitted.
  const knownModules = [
    'analysis/harness-v3-delivery/renewal-20261114/compat/appearance-visibility/dsh-r3/src/inputs.mjs',
    'analysis/harness-v3-delivery/renewal-20261114/compat/ui-fidelity/r2-current-provider/src/public-display.mjs',
    'analysis/harness-v3-delivery/renewal-20261114/compat/public-identity-panel-0718/source-proof.mjs',
    'analysis/harness-v3-delivery/renewal-20261114/compat/ui-fidelity/src/display-projection.mjs',
  ];
  function pinSeeds(value) {
    if (value && typeof value === 'object') {
      if (Number.isSafeInteger(value.bytes) && /^[a-f0-9]{64}$/u.test(value.sha256 ?? '') && typeof (value.path ?? value.file) === 'string') evidenceSeeds.add(value.path ?? value.file);
      for (const child of Object.values(value)) pinSeeds(child);
    }
  }
  for (const path of knownModules) { const module = await import(pathToFileURL(resolve(root, path))); pinSeeds(module); }
  const fixedFiles = new Map(), addresses = new Map();
  const identities = new Map();
  const pin = bytes => ({ bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
  const allowedRoots = [resolve(root), resolve(root, '..', 'dsh-builds', 'rc2-ddac9676', 'node_modules', '.pnpm')];
  const exactOutside = new Set([...evidenceSeeds].map(value => resolve(value)));
  const allowed = path => exactOutside.has(path) || allowedRoots.some(base => { const rel = relative(base, path); return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel); });
  async function addFile(path) {
    path = resolve(path);
    if (fixedFiles.has(path) || (!allowed(path) && !deploymentByOriginal.has(path))) return;
    if (normalDeploymentInput) {
      const row = deploymentByOriginal.get(path);
      if (!row) return;
      fixedFiles.set(path, { path: row.path, source: row.source, original: path, bytes: row.source.length });
      identities.set(path, row.audit);
      addresses.set(path, { original: coordinates.locator(path), relative: row.path.slice(installation.length + 1), ...row.deployment, audit: row.audit });
      return;
    }
    let info; try { info = await stat(path); } catch (error) { if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return; throw error; }
    if (!info.isFile()) return;
    const bytes = await readBuildSource(path);
    const index = fixedFiles.size, parserRelative = allowedRoots[1] && relative(allowedRoots[1], path);
    const target = parserRelative && !parserRelative.startsWith('..') && !isAbsolute(parserRelative)
      ? `${resourcePrefix}/parsers/${parserRelative.replaceAll('\\', '/')}`
      : `${resourcePrefix}/${index}/${path.split(/[\\/]/u).at(-1)}`;
    const deployed = deploymentByOriginal.get(path);
    if (normalDeploymentInput && (!deployed || deployed.audit.bytes !== bytes.length || deployed.audit.sha256 !== pin(bytes).sha256)) fail('normal部署输入来源漂移：' + path);
    fixedFiles.set(path, { path: target, source: deployed?.source ?? bytes, original: path, bytes: (deployed?.source ?? bytes).length });
    identities.set(path, pin(bytes));
    addresses.set(path, { original: coordinates?.locator(path) ?? path, relative: relative(resolve(root, installation), resolve(root, target)).replaceAll('\\', '/'),
      ...pin(deployed?.source ?? bytes), ...(deployed ? { audit: deployed.audit } : {}) });
    if (path.endsWith('.json')) {
      let value; try { value = JSON.parse(bytes); } catch { return; }
      const queue = [];
      function scan(value) { if (typeof value === 'string' && isSourceLiteral(value)) queue.push(value.startsWith('file:') ? fileURLToPath(value) : value); else if (value && typeof value === 'object') Object.values(value).forEach(scan); }
      scan(value);
      for (const next of queue) await addFile(next);
    }
  }
  async function addDirectory(path) {
    const packageBase = resolve(path);
    if (!allowed(packageBase)) return;
    if (normalDeploymentInput) {
      const row = normalDeploymentInput.addresses?.find(row => row.directory && resolve(row.original) === packageBase);
      if (row) addresses.set(packageBase, { original: coordinates.locator(packageBase), relative: row.relative, directory: true });
      return;
    }
    async function visit(current) {
      for (const item of await readdir(current, { withFileTypes: true })) {
        const full = resolve(current, item.name);
        if (item.isSymbolicLink()) fail('固定parser库存不得包含软链。');
        if (item.isDirectory()) await visit(full); else if (item.isFile()) await addFile(full);
      }
    }
    try { if (!(await stat(packageBase)).isDirectory()) return; } catch (error) { if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return; throw error; }
    await visit(packageBase);
    addresses.set(packageBase, { original: coordinates?.locator(packageBase) ?? packageBase, relative: `${resourcePrefix.slice(installation.length + 1)}/parsers/${relative(allowedRoots[1], packageBase).replaceAll('\\', '/')}`, directory: true });
  }
  if (normalDeploymentInput) {
    for (const row of deploymentRows) await addFile(row.original);
    for (const row of normalDeploymentInput.addresses ?? []) if (row.directory) await addDirectory(row.original);
  }
  for (const path of evidenceSeeds) await addFile(path);
  for (const path of evidenceSeeds) if (relative(allowedRoots[1], resolve(path)).startsWith('..') === false) await addDirectory(path);
  for (const path of importedSources) {
    await addFile(path);
    // Original source-relative config/runtime reads still use their exact old address through the reader.
    const local = dirname(path);
    for (const item of ['local-nav-runtime.js', '../state/pins.generated.json', '../state-final/pins.generated.json']) await addFile(resolve(local, item));
  }
  const resources = [...fixedFiles.values()];
  const policyValidators=[];
  for(const [original,role] of [[currentPolicyPath,'r6-current-policy'],[resolve(root,policyBase,'visibility-current-candidate/validate-proposal.mjs'),'approved-source-policy'],[resolve(root,policyBase,'visibility-protocol-correction/r3/validate-proposal.mjs'),'approved-nine-key-at3-policy']])policyValidators.push({original: coordinates?.locator(original) ?? original,role,
    ...pin(deploymentByOriginal.get(original)?.source ?? await readFile(original)), ...(normalDeploymentInput ? { audit: identities.get(original) } : {})});
  resources.push({ path: `${installation}/fixed-display-resources/router-addresses.json`, source: `${JSON.stringify({ contract: 'c01-fixed-resource-addresses@1',
    ...(normalDeploymentInput ? { normalDeploymentIdentity: true } : {}),
    sourceStrings: coordinates ? (normalDeploymentInput.checkpointSourceStrings ?? sourceStrings).map(coordinates.locator) : sourceStrings, resources: [...addresses.values()],policyValidators }, null, 2)}\n`, role: 'exact-fixed-source-locator-evidence' });
  const bridgePath = 'packages/client/creator-panel/src/host/c01-fidelity-host-bridge.mjs';
  const bridge = projectInstalledDisplayBridge(await readFile(resolve(root, bridgePath), 'utf8'), { typescript: ts, bridgePath, bundlePath: FIXED_DISPLAY_ROUTER_TARGET });
  importedSources.add(resolve(root, bridgePath));
  await addFile(resolve(root, bridgePath));
  const config = JSON.parse(await readFile(resolve(root, 'analysis/harness-v3-delivery/renewal-20261114/compat/appearance-visibility/codex-r6/state-final/pins.generated.json'), 'utf8'));
  const targetRoles = {};
  for (const [role, exportName] of Object.entries({ runtime: 'installedAssignmentRuntime', provider: 'installedAssignmentProvider', bridge: 'createContextIframeHost' })) {
    const originalSource = resolve(config.install[role].path), evidence = fixedFiles.get(originalSource);
    if (!evidence || identities.get(originalSource)?.bytes !== config.install[role].bytes || identities.get(originalSource)?.sha256 !== config.install[role].sha256) fail('角色原批准内容漂移。');
    if (!resources.some(row => row.path === evidence.path)) resources.push(evidence);
    targetRoles[role] = { exportName, bundlePath: FIXED_DISPLAY_ROUTER_TARGET, originalSource: relative(root, originalSource).replaceAll('\\', '/'),
      sourceEvidence: { path: evidence.path, approved: { bytes: config.install[role].bytes, sha256: config.install[role].sha256 },
        ...(normalDeploymentInput ? { deployment: pin(evidence.source) } : {}) } };
  }
  const targetRecord = { contract: INSTALLED_DISPLAY_BUNDLE_TARGET_CONTRACT, bundle: { path: FIXED_DISPLAY_ROUTER_TARGET, ...pin(Buffer.from(result.outputFiles[0].text)) },
    ...(normalVmExecution ? { normalExecutionDomain: { selection: 'normal-default-vm',
      factory: 'harness-v1/code-snapshot.mjs', helper: 'harness-v1/code-snapshot-vm.mjs',
      projections: projections.filter(row => row.kind === 'normal-vm-default'), sourceInputs: normalVmSources } } : {}),
    fixedImportCount: projections.filter(row => row.kind === 'fixed-imports').reduce((n, row) => n + row.edits.length, 0), roles: targetRoles,
    inputs: [...importedSources].map(path => ({ path: relative(root, path).replaceAll('\\', '/'), ...identities.get(path) })),
    fixedImportProjections: projections.filter(row => row.kind === 'fixed-imports'),
    policyExecutionRegistry: policyValidators.map(row=>({...row,exportName:'loadInstalledDisplayPolicyValidator',bundlePath:FIXED_DISPLAY_ROUTER_TARGET,
      originalSource:relative(root,row.original).replaceAll('\\','/'),sourceEvidence:fixedFiles.get(resolve(row.original))?.path})),
    policyExecutionProjections: projections.filter(row=>row.kind==='policy-execution'),
    runtimeExecutionProjections: projections.filter(row=>row.kind==='fixed-runtime-literal-import'),
    cumulativeExports: [
      {originalSource:'packages/client/creator-panel/src/host/scene-firstscreen-display.mjs',bundlePath:FIXED_DISPLAY_ROUTER_TARGET,
        names:['loadSceneFirstscreenSource','SCENE_FIRSTSCREEN_APPROVAL_CONTRACT','SCENE_FIRSTSCREEN_ACTOR_KEYS','SCENE_FIRSTSCREEN_SCENE_KEYS','SCENE_FIRSTSCREEN_PUBLIC_KEYS','SOURCE_HTML_BYTES','SOURCE_HTML_SHA256','validateSceneFirstscreenApproval','validateSceneFirstscreenTarget','sceneFirstscreenApprovalSha256','SCENE_FIRSTSCREEN_IDENTITY_CONTRACT','createSceneFirstscreenFrameFromState']},
      {originalSource:'analysis/harness-v3-delivery/renewal-20261114/compat/ui-fidelity/src/display-projection.mjs',bundlePath:FIXED_DISPLAY_ROUTER_TARGET,names:['loadDisplayFacts']},
    ],
    bridgeProjection: { ...bridge.transformation, original: bridge.original, postimage: pin(Buffer.from(bridge.source)) } };
  if (normalDeploymentInput) {
    targetRecord.normalDeploymentIdentity = true;
    // Full original/projection bodies are build SOURCE audit, not rewritten runtime audit text.
    const runtimeProjection = ({ path, kind, edits, selection }) => ({ path, kind, selection,
      ...(edits ? { edits: edits.map(({ start, end, targets }) => ({ start, end, targets })) } : {}) });
    if (targetRecord.normalExecutionDomain) {
      targetRecord.normalExecutionDomain.sourceInputs = normalVmSources.map(({ path, bytes }) => ({ path, bytes, identityKind: 'original-build-source-audit' }));
      targetRecord.normalExecutionDomain.projections = targetRecord.normalExecutionDomain.projections.map(runtimeProjection);
    }
    for (const key of ['fixedImportProjections', 'policyExecutionProjections', 'runtimeExecutionProjections'])
      targetRecord[key] = targetRecord[key].map(runtimeProjection);
    Object.assign(targetRecord, JSON.parse(coordinates.text(JSON.stringify(targetRecord))));
  }
  resources.push({ path: `${installation}/fixed-display-resources/bundle-targets.json`, source: `${JSON.stringify(targetRecord, null, 2)}\n`, role: 'builder-source-to-bundle-targets' });
  return { target: FIXED_DISPLAY_ROUTER_TARGET, source: result.outputFiles[0].text, resources, projections, metafile: result.metafile, targetRecord, bridge,
    originalGraph: graph, fixedImports: projections.filter(row => row.kind === 'fixed-imports').reduce((n, row) => n + row.edits.length, 0),
    userExecutionEdges: graph.dynamic.filter(row => ['harness-v1/code-snapshot.mjs', 'packages/client/creator-panel/src/host/assignment-player-state-provider.mjs'].includes(row.path)),
    ...(normalDeploymentInput ? { deploymentAudit: deploymentRows.map(({ source, ...row }) => row) } : {}),
    ...(selectedVmSources ? { normalVmSourceInputs: normalVmSources } : {}),
    ...(indexedFixedResources ? { indexedFixedResources: true, buildSourceClosure, readerProjection } : {}),
    productClosureAccepted: false, actualInstallation: false };
}
