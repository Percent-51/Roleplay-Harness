#!/usr/bin/env node
import process from 'node:process';
import { createInterface } from 'node:readline';
import { readdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadWork } from './work.mjs';
import { createPersistentRuntime, createPersistentLivingWorldRuntime } from './runtime.mjs';
import { validateReasoningMode } from './reasoning.mjs';
import { REBIRTH_COMMAND } from './rebirth.mjs';

const HERE=dirname(fileURLToPath(import.meta.url));
const USAGE=`用法：
  node packages/cooperative-rp-runtime/cli.mjs list
  node packages/cooperative-rp-runtime/cli.mjs play --work harbor-night --instance my-harbor

选项：
  --work <ID或JSON路径>      选择作品（恢复须同一作品版本和内容）
  --instance <ID>           独立存档ID；相同ID正常恢复
  --data-root <路径>        默认本域analysis/cooperative-rp-runtime-20261116/player-data
  --backend <模块路径>      显式宿主注入；未另选连接时保原玩家连接
  --test-grant-id <ID>      独立试玩只走已授权的 Linmou；不能和 --backend 同用
  --runtime living-world   显式选择产品v2三档流程；省略保原协作入口
  --reasoning <模式>        auto / fast / standard / deep；旧low/medium/high仍可用
                           省略时恢复已有配置；living-world未配默认standard，deep仅手动

交互：普通输入是给主持的行动/玩法请求。
  /say <人物ID,人物ID> <台词>  明确让谁听到这句话
  /state                      查看已提交正文与可见资料
  /reasoning [模式]            查看或在空闲时设置下一轮模式，并随存档保存
  /cancel                     取消在途轮次，保留此前存档
  /save 或 /quit              等在途轮次收敛，正常保存关闭
  /rebirth                    在支持轮回的作品中，确认从已保存死档进入下一世
生成中也能输入 /cancel。Ctrl+C优先取消；空闲时正常关闭。
`;

export async function listWorks(){
  // 作品库目录数组不是work；其它JSON仍走原严格loadWork，不静默吞坏作品。
  const names=(await readdir(join(HERE,'works'))).filter(name=>name.endsWith('.json')&&name!=='catalog.json').sort();
  return Promise.all(names.map(async name=>{
    const path=join(HERE,'works',name),work=await loadWork(path);
    return {id:work.id,title:work.title,version:work.version,path};
  }));
}

// 仅公开固定分类，不展开cause.message、任务原文、私密引用或provider诊断。
export function failureFeedback(reason, state) {
  const codes = new Set(), seen = new Set();
  for (let error = reason; error && !seen.has(error); error = error.cause) { seen.add(error); codes.add(error.code); }
  const saved = `当前已提交 ${state.turns} 轮；游戏时间 ${state.time} 分钟。`;
  if (!state.busy && (codes.has('MODEL_CANCELLED') || codes.has('TURN_CANCELLED'))) return `本轮已取消，未提交；${saved}可继续输入或 /save。\n`;
  if (codes.has('LIFECYCLE_ENDED')) return `这一世已结束，不能继续本世行动。${saved}${state.lifecycle?'可 /rebirth 进入下一世，或 /save 退出。':'可 /state 查看或 /save 退出。'}\n`;
  if (codes.has('REBIRTH_REQUIRES_DEATH')) return `这一世仍在继续，不能轮回。${saved}\n`;
  if (codes.has('COMPARISON_GRANT_UNAVAILABLE')) return `当前试玩许可不可用，本轮未开始；${saved}可 /state 或 /save。\n`;
  if (codes.has('MODEL_JSON_INVALID')) return `模型协作输出格式失败，本轮未提交；${saved}未自动重发。\n`;
  if (codes.has('SOURCE_UNAVAILABLE')) return `协作来源校验未通过，本轮未提交；${saved}未自动重发。\n`;
  if (codes.has('UNSUPPORTED_REASONING_EFFORT')) return `当前连接不支持所选推理档位，本轮未提交；${saved}未自动降档或重发。\n`;
  if (['CALL_BUDGET_EXHAUSTED','HOST_BUDGET_EXHAUSTED','QUERY_BUDGET_EXHAUSTED','MODEL_OUTPUT_BUDGET_EXHAUSTED'].some(code=>codes.has(code))) return `本轮达到协作预算，未提交；${saved}未自动重发。\n`;
  return `${saved}${state.busy ? '已有轮次仍在处理，可 /state 或 /cancel。' : '本次输入失败，未自动重发。'}\n`;
}

export async function interactive({runtime,beforeSubmit,input=process.stdin,output=process.stdout,error=process.stderr}){
  const opening=runtime.read();
  const lifeLine=state=>state.lifecycle?.status==='dead'?'本世已结束。输入 /rebirth 确认进入下一世，或 /save 保留死档退出。\n':
    state.lifecycle?`第 ${state.lifecycle.cycle} 世。\n`:'';
  output.write(`\n${opening.title} · 实例 ${runtime.instanceId} · 已提交 ${opening.turns} 轮\n`);
  if(!opening.history.length){
    const scene=opening.materials.find(row=>row.id==='scene:initial');
    if(scene)output.write(`\n${scene.text}\n`);
  }
  for(const row of opening.history)output.write(`\n${row.text}\n`);
  output.write(lifeLine(opening));
  output.write('行动直接输入；指定发言用 /say 人物ID,人物ID 台词。/state /cancel /save\n');
  if(runtime.getReasoningConfig)output.write(`推理模式：${runtime.getReasoningConfig().reasoningMode??'原未指定配置'}；/reasoning 查看或设置下一轮。\n`);
  if(opening.tierCapabilities?.notice)output.write(`${opening.tierCapabilities.notice}\n`);
  const rl=createInterface({input,output,terminal:input.isTTY===true});
  const jobs=new Set();let ending=false, savedClosure;
  function closeSaved() {
    return savedClosure ??= (async()=>{
      const state=runtime.read();
      await runtime.close();
      output.write(`已保存 ${state.turns} 轮；游戏时间 ${state.time} 分钟；实例已正常关闭。\n`);
    })().catch(reason=>{savedClosure=undefined;throw reason;});
  }
  const done=new Promise((resolveDone,rejectDone)=>{
    async function handle(line){
      line=line.trim();if(!line)return;
      if(line==='/cancel'){output.write(runtime.cancel()?'正在取消；等待已启调用收敛。\n':'当前没有在途轮次。\n');return;}
      if(line==='/reasoning'||line.startsWith('/reasoning ')){
        const mode=line.slice('/reasoning'.length).trim();
        if(mode)runtime.setReasoningMode(validateReasoningMode(mode));
        output.write(`推理模式：${runtime.getReasoningConfig().reasoningMode??'原未指定配置'}；deep仅手动；fast按回合类型转standard。\n`);
        if(runtime.read().tierCapabilities?.notice)output.write(`${runtime.read().tierCapabilities.notice}\n`);
        return;
      }
      if(line==='/state'){
        const state=runtime.read({sharedOpening:true});output.write(`已提交 ${state.turns} 轮；游戏时间 ${state.time} 分钟；${state.busy?'生成中':'空闲'}\n`);
        output.write(lifeLine(state));
        if(state.survival){
          const {hunger,thirst,supplies}=state.survival;
          output.write(`饥饿：${hunger} · 口渴：${thirst}\n`);
          output.write(`随身食水：${supplies.map(({quantity,unit,name,expired})=>`${quantity}${unit}${name}${expired?'（已过期）':''}`).join('、')||'无'}\n`);
        }
        for(const {name,items} of state.placement?.spots??[]){
          const labels=items.map(item=>`${item.quantity}${item.unit}${item.name}${item.expired?'（已过期）':''}`);
          output.write(`存放 · ${name}：${labels.join('、')||'无'}\n`);
        }
        for(const row of state.materials)output.write(`[${row.kind}] ${row.text}\n`);
        return;
      }
      if(line==='/save'||line==='/quit'){
        ending=true;output.write('保存已提交状态，等待在途轮次收敛后关闭。\n');
        try { await Promise.allSettled([...jobs]);await closeSaved();rl.close(); }
        catch (reason) { ending=false;throw reason; }
        return;
      }
      let value={text:line,communications:[]};
      const rebirth=line===REBIRTH_COMMAND&&!!opening.lifecycle;
      if(line.startsWith('/say ')){
        const match=/^\/say\s+(\S+)\s+([\s\S]+)$/.exec(line);
        if(!match)throw new Error('用法：/say 人物ID,人物ID 台词');
        value={text:`我对指定人物说：“${match[2]}”`,communications:[{text:match[2],recipients:match[1].split(',')}]};
      }else if(line.startsWith('/')&&!rebirth)throw new Error('未知命令；可用 /state /cancel /save /say /reasoning');
      let result, startedAt;
      try {
        if(!rebirth&&beforeSubmit)await beforeSubmit();
        output.write(rebirth?'正在保存轮回选择。\n':'正在协作处理；此时仍可 /cancel。\n');
        startedAt = performance.now();
        result=await runtime.submit(value);
      }
      catch (reason) { output.write(failureFeedback(reason,runtime.read()));throw reason; }
      output.write(`\n${result.text}\n\n`);
      const state=runtime.read();
      if(rebirth||state.lifecycle?.status==='dead')output.write(lifeLine(state));
      const elapsedSeconds = ((performance.now() - startedAt) / 1000).toFixed(1);
      if (result.replayed) output.write(`存档回放，用时 ${elapsedSeconds} 秒；0 次新模型调用。\n`);
      else output.write(`本轮用时 ${elapsedSeconds} 秒；模型调用 ${result.collaboration.calls.length} 次。\n`);
    }
    rl.on('line',line=>{
      if(ending)return;
      const job=handle(line);jobs.add(job);
      job.catch(reason=>error.write(`${reason.code??reason.name}: ${reason.message}\n`)).finally(()=>{
        jobs.delete(job);if(!ending && input.isTTY)rl.prompt();
      });
    });
    rl.on('SIGINT',()=>{
      if(runtime.read().busy){runtime.cancel();output.write('\n正在取消；此前已提交状态保留。\n');}
      else {ending=true;rl.close();}
    });
    rl.once('close',()=>{
      ending=true;
      Promise.allSettled([...jobs]).then(closeSaved).then(resolveDone,rejectDone);
    });
  });
  if(input.isTTY){rl.setPrompt('crp> ');rl.prompt();}
  await done;
}

export async function main(argv=process.argv.slice(2)){
  const [command,...rest]=argv;
  if(!command||['help','--help','-h'].includes(command)){process.stdout.write(USAGE);return;}
  if(command==='list'){
    if(rest.length)throw new Error('list不接受额外参数');
    for(const work of await listWorks())process.stdout.write(`${work.id}\t${work.title}\t${work.version}\n`);
    return;
  }
  if(command!=='play')throw new Error('命令须为list或play');
  const options={};
  for(let index=0;index<rest.length;index+=2){
    const key=rest[index],value=rest[index+1];
    if(!['--work','--instance','--data-root','--backend','--reasoning','--test-grant-id','--runtime'].includes(key)||!value||Object.hasOwn(options,key))throw new Error(`未知、重复或缺值参数：${key}`);
    options[key]=value;
  }
  if(!options['--work']||!options['--instance'])throw new Error('play须明确--work和--instance，以免覆盖/误开存档');
  const testGrantId=options['--test-grant-id'];
  if(testGrantId&&options['--backend'])throw new Error('--test-grant-id 与 --backend 不能同用');
  if(options['--runtime']!==undefined&&options['--runtime']!=='living-world')throw new Error('--runtime只支持living-world；省略保原入口');
  if(options['--reasoning'])validateReasoningMode(options['--reasoning']);
  const available=await listWorks(),selected=available.find(work=>work.id===options['--work']);
  const work=await loadWork(selected?.path??resolve(options['--work']));
  const factory=options['--backend']?await import(pathToFileURL(resolve(options['--backend'])).href)
    :await import('../../tests/cooperative-rp-runtime/official-backend.mjs');
  let beforeSubmit;
  if(testGrantId){
    const { launchComparisonArm }=await import('../../tests/cooperative-rp-runtime/quality143.mjs');
    beforeSubmit=()=>launchComparisonArm(testGrantId,()=>{});
    await beforeSubmit();
  }
  const openBackend=testGrantId?factory.openLinmouTestBackend:factory.openOfficialBackend??factory.createBackend;
  if(typeof openBackend!=='function')throw new Error(testGrantId?'测试后端缺少 openLinmouTestBackend':'后端模块须导出openOfficialBackend或createBackend');
  const backend=await openBackend({maxTokens:16384,onCall:call=>{
    if(call.endedAt)process.stderr.write(`[model] ${call.agentId??'role'} ${call.durationMs??''}ms ${call.error?.code??call.finish??''}\n`);
  }});
  let runtime;
  try{
    const dataRoot=options['--data-root']?resolve(options['--data-root']):resolve(HERE,'../../analysis/cooperative-rp-runtime-20261116/player-data');
    const openRuntime=options['--runtime']==='living-world'?createPersistentLivingWorldRuntime:createPersistentRuntime;
    runtime=openRuntime({work,backend,instanceId:options['--instance'],dataRoot,groundPlayerActions:true,requireGroundedSpeech:true,onEvent:event=>{
      if(event.type==='cooperative.resolved')process.stderr.write(`[${event.kind}] ${event.taskId} 已解决\n`);
    }});
    if(options['--reasoning'])runtime.setReasoningMode(options['--reasoning']);
    await interactive({runtime,beforeSubmit});
  }finally{await runtime?.close();await backend.close?.();}
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  main().catch(error=>{process.stderr.write(`${error.code??error.name}: ${error.message}\n`);process.exitCode=1;});
}
