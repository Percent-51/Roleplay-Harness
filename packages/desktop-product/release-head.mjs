import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const root = new URL('../../', import.meta.url);
const git = (...args) => execFileSync('git', args, { cwd: root, windowsHide: true, maxBuffer: 64 << 20 });
const names = bytes => bytes.toString().split('\0').filter(Boolean);

const productRuntime = new Set([
  'packages/client/runtime-shell/startup-film.html',
  'packages/desktop-product/batch1-02-agent-bridge.mjs',
  'packages/desktop-product/default-agent-tool-transport.mjs',
  'packages/desktop-product/rph-0.2-card-working-copy.mjs',
  'packages/desktop-product/rph-0.2-draft-workshop.mjs',
  'packages/desktop-product/rph-0.2-workshop-agent-tools.mjs',
  'packages/desktop-product/workshop-edit-review.mjs',
  'packages/desktop-product/workshop-entry-patch.mjs',
  'packages/desktop-product/workshop-skills.mjs',
  'packages/dsh-harness/author-goals.mjs',
  'packages/dsh-harness/author-packet.mjs',
  'packages/client/runtime-shell/batch2-clients.mjs',
  'packages/client/runtime-shell/play-drafts.mjs',
  'packages/client/runtime-shell/rph-0.2-transport.mjs',
  'packages/desktop-product/host-plugin-consent.mjs',
  'packages/local-plugins/market.mjs',
  'packages/desktop-product/rph-0.2-assembly.mjs',
  'packages/desktop-product/rph-0.2-card-codec.mjs',
  'packages/desktop-product/rph-0.2-current-archive.mjs',
  'packages/desktop-product/rph-0.2-real-host-adapter.mjs',
  'packages/desktop-product/rph-0.2-model-provider.mjs',
  'packages/desktop-product/rph-0.2-st-shell-host.mjs',
  'packages/desktop-product/st-interrupted-reply.mjs',
  'packages/desktop-product/rph-0.2-agent-tavern-host.mjs',
]);
const developmentNotes = new Set([
  'packages/agent-tavern-runtime/LONG_SESSION.md',
  'packages/agent-tavern-runtime/native-settings.md',
  'packages/desktop-product/stage211-api.md',
  'packages/cooperative-rp-runtime/team-engine/scene-presence.md',
  'packages/client/runtime-shell/README.md',
  'packages/desktop-product/docs/rph-0.2-api.md',
  'packages/dsh-harness/CONTRACT.md',
]);
const liveSource = name => productRuntime.has(name) || developmentNotes.has(name) || /^packages\/(?:client\/(?:v17-desktop-ui|v27-mobile-ui)\/|(?:agent-tavern-runtime|cooperative-rp-runtime|compatibility|memory-service)\/)/.test(name)
  && /\.(?:mjs|css|md|tsx?|html)$/.test(name) && !/\/(?:works|dsh-runtime|vendor|node_modules)\//.test(name);
// These files also execute in the build process, not only in the shipped app.
const buildInputs = new Set([
  'packages/agent-tavern-runtime/original-ui-libraries.mjs',
  'packages/compatibility/native-editing-release-projection.mjs',
  'packages/cooperative-rp-runtime/work-package/desktop-host-adapter.mjs',
  'packages/cooperative-rp-runtime/work-package/builtin-package-registry.mjs',
  'packages/cooperative-rp-runtime/work-package/apocalypse-anchor-stage.mjs',
]);
// Design notes live next to the runtime modules. Freeze them with the
// module set, but never accept them as client assets or packaged resources.
const developmentContract = name => developmentNotes.has(name) || /^packages\/cooperative-rp-runtime\/lwn\/[a-z][a-z0-9-]*\.md$/.test(name);

// Read committed bytes even for modules that are clean at launch. An editor
// may save the first change after staging but before the final comparison.
function snapshot(head, paths) {
  if (paths.some(name => /[\r\n]/.test(name))) throw Error('冻结源码路径含换行');
  const input = paths.map(name => head + ':' + name + '\n').join('');
  const output = execFileSync('git', ['cat-file', '--batch'], { cwd: root, windowsHide:true, maxBuffer:64 << 20, input });
  let offset = 0;
  const bytes = new Map();
  for (const name of paths) {
    const header = output.indexOf(10, offset);
    const row = /^[a-f0-9]{40} blob (\d+)$/.exec(output.toString('ascii', offset, header));
    if (!row) throw Error('冻结提交缺少源码：' + name);
    const end = header + 1 + Number(row[1]);
    if (output[end] !== 10) throw Error('冻结源码不完整：' + name);
    bytes.set(name, output.subarray(header + 1, end));
    offset = end + 1;
  }
  if (offset !== output.length) throw Error('冻结源码清单不匹配');
  return bytes;
}

export function pinReleaseHead(head) {
  if (!/^[0-9a-f]{40}$/.test(head)) throw Error('发行冻结需要完整 Git 提交号');
  const tracked = new Set(names(git('ls-tree', '-rz', '--name-only', head)));
  // Work packages may undergo exact import resolution and notices are read
  // independently. They retain the original fixed dirty-list gate.
  const frozen = new Set([...tracked].filter(name => liveSource(name) && !buildInputs.has(name)
    && (!name.endsWith('.md') || developmentContract(name)) && !name.startsWith('packages/cooperative-rp-runtime/work-package/')));
  function changes() {
    if (git('rev-parse', 'HEAD').toString().trim() !== head) throw Error('发行 HEAD 不匹配');
    const dirty = names(git('diff', '--no-renames', '--name-only', '-z', head, '--', 'packages', 'scripts', 'LICENSE', 'docs/user-guide-0.2', 'docs/third-party-licenses.md', 'harness-v1'));
    for (const name of dirty) {
      if (!tracked.has(name) || !liveSource(name) || buildInputs.has(name))
        throw Error('必须先冻结构建工具和资源：' + name);
    }
    const extra = names(git('ls-files', '--others', '--exclude-standard', '-z', '--',
      'packages/mobile-android/full-app/', 'packages/desktop-release/installer02/'));
    if (extra.length) throw Error('原生壳含未登记的输入：' + extra[0]);
    return dirty.filter(name => !frozen.has(name));
  }
  const dirty = changes();
  const sourceOverrides = snapshot(head, [...frozen, ...dirty]);
  function checkNames(paths) {
    for (const name of paths) {
      if (developmentContract(name)) throw Error('发行输入含内部开发契约：' + name);
      if ((name === 'LICENSE' || /^(?:packages|scripts|docs|harness-v1)\//.test(name)) && !name.includes('/node_modules/') && !tracked.has(name))
        throw Error('发行输入不在冻结提交：' + name);
    }
  }
  function check() {
    if (changes().join('\0') !== dirty.join('\0')) throw Error('发行期间工作区变更范围已变化，请重新核对构建输入');
  }
  return Object.freeze({ head, sourceOverrides, checkNames, check,
    async verify(destination, files) {
      const included = new Set(files.map(row => row.path));
      checkNames(included);
      for (const [name, bytes] of sourceOverrides) {
        if (included.has(name) && !(await readFile(join(destination, name))).equals(bytes))
          throw Error('载荷与冻结版本不符：' + name);
      }
      check();
    },
  });
}
