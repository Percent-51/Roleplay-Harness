import {readFile,realpath,stat} from 'node:fs/promises';
import {basename,dirname,join} from 'node:path';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {isDeepStrictEqual as same} from 'node:util';

const st='sillytavern';
const text=value=>typeof value==='string'&&value.trim()!=='';
const id=value=>text(value)&&/\.png$/u.test(value)&&!/[\\/\x00-\x1f<>:"|?*]/u.test(value);
const fail=(code,message)=>{throw Object.assign(new Error(message),{code});};

/** All dependencies belong to the same trusted, managed ST profile. */
export async function createStNativeLorePorts({dataRoot,distributionRoot,adapter,readOrigin}={}) {
  if(!dataRoot||!distributionRoot||![adapter?.listWorks,adapter?.importCard,readOrigin].every(fn=>typeof fn==='function')) {
    throw new TypeError('需要同一 ST 实例的原活动档、人物目录与原导入端口');
  }
  const root=await realpath(dataRoot);
  const characters=join(root,'default-user','characters');
  if(await realpath(characters)!==characters) fail('CREATOR_SOURCE_INVALID','ST 人物目录不在当前受管 profile');
  const pkgFile=join(distributionRoot,'package.json');
  const pkg=JSON.parse(await readFile(pkgFile,'utf8'));
  if(pkg.name!==st||pkg.version!=='1.19.0'||pkg.license!=='AGPL-3.0') fail('CREATOR_SOURCE_INVALID','ST 原端版本与已验样本不同');
  const {read}=await import(pathToFileURL(join(distributionRoot,'src','character-card-parser.js')).href);
  const {PNG}=createRequire(pkgFile)('pngjs');

  async function readCard(workId) {
    if(!id(workId)) fail('CREATOR_SOURCE_INVALID','原端人物键不是可读取的 PNG 文件名');
    const file=await realpath(join(characters,workId));
    if(dirname(file)!==characters||basename(file)!==workId||!(await stat(file)).isFile()) {
      fail('CREATOR_SOURCE_INVALID','人物文件不属于当前原端目录');
    }
    return readFile(file);
  }
  function assertOrigin(expected) {
    const current=readOrigin();
    if(expected?.runtimeId!==st||current?.runtimeId!==st||!text(expected.sessionId)||
      expected.workId!==current.workId||expected.sessionId!==current.sessionId) {
      fail('CREATOR_ORIGIN_CHANGED','ST 当前人物或会话已切换');
    }
  }
  const relevant=bytes=>{
    const {chat,create_date,...card}=JSON.parse(read(bytes));
    return card;
  };
  return Object.freeze({
    native:Object.freeze({readOrigin,async readOriginal(origin){
      assertOrigin(origin);
      const bytes=await readCard(origin.workId);
      assertOrigin(origin);
      return bytes;
    }}),
    publication:Object.freeze({
      listWorks:()=>adapter.listWorks(),
      importStCard:({bytes,fileName})=>adapter.importCard({bytes,fileName}),
      async verifyImported({workId,prepared}){
        const actual=await readCard(workId);
        if(!same(relevant(actual),relevant(prepared.bytes))) return false;
        const expectedImage=PNG.sync.read(prepared.bytes),actualImage=PNG.sync.read(actual);
        return actualImage.width===expectedImage.width&&actualImage.height===expectedImage.height&&
          actualImage.data.equals(expectedImage.data);
      },
    }),
  });
}
