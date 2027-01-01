import * as fs from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { desktop02Layout } from './layout.mjs';
import { createInstallationRegistration, encodeInstallationRegistryExport, installationSnapshotForProduct,
  INSTALLATION_REGISTRY_KEYS, PREVIOUS_REGISTRY_FILES } from './installation-registration.mjs';
import { inspectPreviousInstallation, restorePreviousInstallation } from './installation-rollback.mjs';

const fail = (code, message) => Object.assign(new Error(message), { code });
async function durable(fileSystem, file, bytes) {
  const handle = await fileSystem.open(file, 'wx'); let primary;
  try { await handle.writeFile(bytes); await handle.sync(); } catch (error) { primary = error; }
  try { await handle.close(); } catch (error) { if (!primary) primary = error; }
  if (primary) throw primary;
}

/** 原安装owner供排他lease/已建注册键；本模块没有目录promotion或第二套回滚。 */
export function createDesktop02Installation({ installationRoot, dataRoot, protectedDataRoots, operationRoot,
  windowsDirectory, previousDirectory, withInstallationStopped, execute = false },
  { fileSystem = fs, runCommand } = {}) {
  if (typeof withInstallationStopped !== 'function') throw fail('DESKTOP_02_INSTALL_STOP_REQUIRED', '安装提交需要原stopped owner lease。');
  const registration = createInstallationRegistration({ installationRoot, protectedDataRoots: [dataRoot, ...(protectedDataRoots ?? [])],
    operationRoot, windowsDirectory, execute }, { fileSystem, runCommand });
  const input = { installationRoot: resolve(installationRoot), protectedDataRoots: [dataRoot, ...(protectedDataRoots ?? [])] };
  return Object.freeze({
    async runPrepared(manifest, finishProduct) {
      const layout = desktop02Layout({ manifest, ...input, dataRoot });
      return withInstallationStopped({ installationRoot: layout.installationRoot, operation: 'register-current-program' }, async () => {
        const request = { installationRoot: layout.installationRoot, appId: layout.product.appId };
        // 原read既确认这两个键的真实归属，也保留完整未知值/空子键。缺首装键保原错误。
        const before = await registration.read(request);
        await fileSystem.mkdir(join(layout.installationRoot, 'resources', 'product'), { recursive: true });
        await durable(fileSystem, layout.registrationManifest,
          JSON.stringify({ format: 'roleplay-harness-desktop-release@1', product: layout.product, sourceFormat: manifest.format }, null, 2) + '\n');
        const snapshot = installationSnapshotForProduct(before, layout.product);
        let committed = false;
        const commit = async () => {
          if (committed) throw fail('DESKTOP_02_INSTALL_COMMITTED', '同一次安装登记已经提交。');
          // 机器安装receipt含实际绝对坐标，只在正式产物门后由本机安装owner生成，不纳可分发库存。
          let previous;
          if (previousDirectory !== undefined) {
            for (const key of Object.keys(INSTALLATION_REGISTRY_KEYS))
              await durable(fileSystem, join(layout.installationRoot, PREVIOUS_REGISTRY_FILES[key]), encodeInstallationRegistryExport(before, key));
            await durable(fileSystem, join(layout.installationRoot, '.rph-previous-installation.ini'), Buffer.from(
              `[RoleplayHarnessPreviousInstallation]\r\nappId=${layout.product.appId}\r\ncurrentVersion=${layout.product.version}\r\npreviousVersion=${before.displayVersion}\r\nfinalDirectory=${layout.installationRoot}\r\npreviousDirectory=${previousDirectory}\r\n`, 'utf16le'));
            previous = await inspectPreviousInstallation(input, { fileSystem });
          }
          const result = await registration.write({ ...request, snapshot });
          const readback = await registration.read(request);
          if (!isDeepStrictEqual(readback, snapshot)) throw fail('DESKTOP_02_INSTALL_READBACK', '登记读回与正式manifest快照不同。');
          committed = true;
          return { written: result.written, appId: snapshot.appId, productVersion: snapshot.displayVersion,
            installationRoot: layout.installationRoot, protectedDataRoots: layout.protectedDataRoots,
            previous: previous ?? null, userDataModified: false };
        };
        return finishProduct({ commit, layout });
      });
    },
    restorePrevious: () => restorePreviousInstallation(input, { fileSystem, installationRegistration: registration, withInstallationStopped }),
  });
}
