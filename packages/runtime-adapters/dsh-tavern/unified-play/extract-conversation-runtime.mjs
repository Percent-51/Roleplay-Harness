import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {dirname,join,resolve} from 'node:path';

/** Keep fixed published declarations by binder identity, not spelling. No
 * complete module factory/apply or application boot is executed. */
function slice({text,filename,ts,roots,bindings=[],topLevel=false}) {
  const options={allowJs:true,noLib:true,noResolve:true,target:ts.ScriptTarget.Latest};
  const host=ts.createCompilerHost(options),original=host.getSourceFile;
  host.getSourceFile=(path,...args)=>resolve(path)===resolve(filename)
    ?ts.createSourceFile(path,text,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS):original(path,...args);
  const program=ts.createProgram([filename],options,host),file=program.getSourceFile(filename),checker=program.getTypeChecker();
  let scope=topLevel?file:undefined;
  if(!scope){
    const find=node=>{if(ts.isPropertyAssignment(node)&&node.name.getText(file)==='factory'&&ts.isArrowFunction(node.initializer))scope=node.initializer.body;ts.forEachChild(node,find);};
    find(file);
  }
  if(!scope?.statements)throw new Error('DSHT_CONVERSATION_FACTORY_CHANGED');
  const entries=[],bySymbol=new Map(),byName=new Map(),imports=new Map();
  const symbol=node=>checker.getSymbolAtLocation(node);
  const names=pattern=>ts.isIdentifier(pattern)?[pattern]:pattern.elements.flatMap(element=>ts.isOmittedExpression(element)?[]:names(element.name));
  function add(pattern,node,source){
    const ids=names(pattern),entry={names:ids.map(id=>id.text),node,source};entries.push(entry);
    for(const id of ids){bySymbol.set(symbol(id),entry);byName.set(id.text,{entry,symbol:symbol(id)});}
  }
  for(const statement of scope.statements){
    if(ts.isVariableStatement(statement)){
      const kind=statement.declarationList.flags&ts.NodeFlags.Const?'const':statement.declarationList.flags&ts.NodeFlags.Let?'let':'var';
      for(const node of statement.declarationList.declarations)add(node.name,node,`${kind} ${node.getText(file)};`);
    }else if((ts.isFunctionDeclaration(statement)||ts.isClassDeclaration(statement))&&statement.name)add(statement.name,statement,statement.getText(file));
    else if(ts.isImportDeclaration(statement)){
      if(statement.importClause?.name)imports.set(symbol(statement.importClause.name),statement.getText(file));
      for(const node of statement.importClause?.namedBindings?.elements??[])imports.set(symbol(node.name),statement.getText(file));
    }
  }
  const external=new Set(bindings),selected=new Set(),used=new Set(),moduleNames=new Set();
  for(const name of external)if(!byName.has(name))throw new Error(`DSHT_CONVERSATION_BINDING_UNKNOWN:${name}`);
  function select(key){
    if(external.has(key?.name)){used.add(key.name);return;}
    if(imports.has(key))throw new Error(`DSHT_CONVERSATION_IMPORT:${imports.get(key)}`);
    const entry=bySymbol.get(key);if(!entry||selected.has(entry))return;
    if(entry.names.some(name=>external.has(name)))throw new Error('DSHT_CONVERSATION_PARTIAL_BINDING');
    selected.add(entry);
    const visit=node=>{
      if(ts.isShorthandPropertyAssignment(node))select(checker.getShorthandAssignmentValueSymbol(node));
      if(ts.isIdentifier(node))select(symbol(node));
      if(ts.isCallExpression(node)&&ts.isIdentifier(node.expression)&&node.expression.text==='require'){
        if(node.arguments.length!==1||!ts.isStringLiteral(node.arguments[0]))throw new Error('DSHT_CONVERSATION_DYNAMIC_REQUIRE');
        moduleNames.add(node.arguments[0].text);
      }
      ts.forEachChild(node,visit);
    };visit(entry.node);
  }
  for(const name of roots){if(!byName.has(name)||external.has(name))throw new Error(`DSHT_CONVERSATION_ROOT:${name}`);select(byName.get(name).symbol);}
  const actual=[...used].sort();
  return{source:`export function createPublishedRuntime({bindings={},modules={}}={}){\n`+
    `for(const key of ${JSON.stringify(actual)})if(!Object.hasOwn(bindings,key))throw new Error('DSHT_CONVERSATION_BINDING:'+key);\n`+
    (actual.length?`const {${actual.join(',')}}=bindings;\n`:'')+
    `const require=name=>{if(!Object.hasOwn(modules,name))throw new Error('DSHT_CONVERSATION_MODULE:'+name);return modules[name];};\n`+
    entries.filter(entry=>selected.has(entry)).map(entry=>entry.source).join('\n')+`\nreturn {${roots.join(',')}};\n}\n`,
    declarations:entries.filter(entry=>selected.has(entry)).flatMap(entry=>entry.names),bindings:actual,modules:[...moduleNames]};
}

export async function extractOfficialConversation({sourceRoot,dependencyAnchor}) {
  const native=createRequire(join(resolve(sourceRoot),'tavern-plugin/package.json')),installed=createRequire(dependencyAnchor),ts=native('typescript');
  const frontend=dirname(installed.resolve('@deepseek-ai/dsh-web-frontend/dist/index.html'));
  const html=await readFile(join(frontend,'index.html'),'utf8'),entry=/<script\b[^>]*\bsrc="\.\/(assets\/[^"/]+\.js)"/.exec(html)?.[1];
  if(!entry)throw new Error('DSHT_CONVERSATION_FRONTEND_ENTRY');
  const primitivesPath=join(frontend,entry),primitiveText=await readFile(primitivesPath,'utf8');
  const store=/"@deepseek-ai\/dsh-client-store":(\w+)/.exec(primitiveText)?.[1],cordis=/"@deepseek-ai\/cordis":(\w+)/.exec(primitiveText)?.[1];
  if(!store||!cordis)throw new Error('DSHT_CONVERSATION_PRIMITIVES_MAP');
  const primitives=slice({text:primitiveText,filename:primitivesPath,ts,topLevel:true,roots:[store,cordis]});
  primitives.source+=`export const primitiveNames=${JSON.stringify({store,cordis})};\n`;
  const metadata=[];
  for(const name of ['dsh-web-frontend','dsh-client-ui-conversation','dsh-client-ui-chat']){
    const path=installed.resolve(`@deepseek-ai/${name}/package.json`),pkg=JSON.parse(await readFile(path,'utf8'));
    if(pkg.version!=='0.2.1-rc.2')throw new Error(`DSHT_CONVERSATION_VERSION:${name}:${pkg.version}`);
    metadata.push({name:pkg.name,version:pkg.version,license:pkg.license,path});
  }
  const load=async(name,roots,bindings)=>{
    const filename=installed.resolve(`@deepseek-ai/${name}/client`);
    return slice({text:await readFile(filename,'utf8'),filename,ts,roots,bindings});
  };
  const conversation=await load('dsh-client-ui-conversation',['ConversationNodeAssembler','ConversationEventRegistry','ConversationViewRegistry','ConversationGroupRegistry','BoundConversation','inspectSystemPrompt','inspectRequestPrompt'],['_deepseek_ai_dsh_client_store','_deepseek_ai_cordis']);
  const chat=await load('dsh-client-ui-chat',['registerConversationNodes','EMPTY_CHAT_SNAPSHOT'],['_deepseek_ai_dsh_client_store']);
  const stream=await load('dsh-api-session-controller',['ClientAssistantStream'],[]);
  return{primitives,conversation,chat,stream,metadata};
}
