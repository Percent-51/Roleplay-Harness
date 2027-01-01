import {readFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createRequire} from 'node:module';
import {extractStoryPeerFrameRuntime} from './extract-story-peer-frames.candidate.mjs';

/** Restore the original list's live-view selection around its extracted
 * content, without mounting the list or its public row UI. */
export async function extractPermanentStoryRuntime(input){
  const base=await extractStoryPeerFrameRuntime({...input,galRoots:[...new Set([...input.galRoots,'useLiveTavernView'])]});
  const plugin=join(resolve(input.sourceRoot),'tavern-plugin'),text=await readFile(join(plugin,'lib/client.js'),'utf8');
  const {parse}=createRequire(join(plugin,'package.json'))('acorn');let list;
  function walk(node){if(!node||typeof node!=='object')return;if(node.type==='FunctionDeclaration'&&node.id?.name==='TavernStoryTranscriptList')list=node;
    for(const value of Object.values(node)){if(Array.isArray(value))value.forEach(walk);else if(value&&typeof value==='object')walk(value);}}
  walk(parse(text,{ecmaVersion:'latest',sourceType:'script'}));if(!list)throw new Error('DSHT_STORY_LIVE_SOURCE');
  const declarations=new Map();for(const statement of list.body.body)if(statement.type==='VariableDeclaration')for(const node of statement.declarations)
    if(node.id.type==='Identifier')declarations.set(node.id.name,text.slice(statement.start,statement.end));
  const take=name=>{if(!declarations.has(name))throw new Error(`DSHT_STORY_LIVE_DECLARATION:${name}`);return declarations.get(name);};
  const selected=['transcript','helperView','liveRevision','storyRevision','projectionView'];
  const helper=`function selectOriginalStoryViews(props,liveView) {\n${selected.map(take).join('\n')}\nreturn {view:projectionView,storyView:props.view,helperView};\n}`;
  const before='function UnifiedStoryProjection(props) {\nconst h = React.createElement;';
  const after=`function UnifiedStoryProjection(props) {\n${take('sessionId')}\n${take('live')}\n${take('liveView')}\nprops = {...props,...selectOriginalStoryViews(props,liveView)};\nconst h = React.createElement;`;
  const returnBefore=`\nreturn {${base.roots.join(',')}};\n}\n`,roots=[...base.roots,'selectOriginalStoryViews'];
  const returnAfter=`\n${helper}\nreturn {${roots.join(',')}};\n}\n`;
  const seams=[{before,after},{before:returnBefore,after:returnAfter}];let source=base.source;
  for(const seam of seams){if(source.split(seam.before).length!==2)throw new Error('DSHT_STORY_LIVE_SEAM');source=source.replace(seam.before,seam.after);}
  let reversed=source;for(const seam of [...seams].reverse())reversed=reversed.replace(seam.after,seam.before);
  if(reversed!==base.source)throw new Error('DSHT_STORY_LIVE_REVERSE');parse(source,{ecmaVersion:'latest',sourceType:'module'});
  return {...base,source,roots,storyLiveViews:{originalList:'TavernStoryTranscriptList',declarations:[...selected,'sessionId','live','liveView'].map(name=>({name,source:take(name)})),seams,reversedToPeerExact:true}};
}
