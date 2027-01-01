import { createHash } from 'node:crypto';
import { lstat, open, realpath } from 'node:fs/promises';
import { join } from 'node:path';

// The build probes node.exe before packaging. Check the approved binary before
// that probe; the release gates still verify the actual copied bytes and literals.
async function readApprovals(file, asset) {
  if (!(await lstat(file)).isFile() || (await realpath(file)).toLowerCase() !== file.toLowerCase())
    throw Error('运行时必须是原目录的普通文件：' + asset.path);
  const input = await open(file, 'r');
  try {
    const digest = createHash('sha256');
    for await (const chunk of input.createReadStream({ autoClose: false })) digest.update(chunk);
    if (digest.digest('hex') !== asset.sha256) throw Error('运行时与审计原件不符：' + asset.path);
    const { size } = await input.stat();
    const entries = [];
    for (const { category, reason, ranges } of asset.approvals) {
      const paths = [];
      for (const range of ranges) {
        const [offset, length] = range;
        if (!Array.isArray(range) || range.length !== 2 || !Number.isSafeInteger(offset) || offset < 0 ||
            !Number.isSafeInteger(length) || length < 1 || offset + length > size)
          throw Error('上游路径审计范围无效：' + asset.path);
        const bytes = Buffer.alloc(length);
        const { bytesRead } = await input.read(bytes, 0, length, offset);
        if (bytesRead !== length) throw Error('上游路径读取不完整：' + asset.path);
        paths.push(bytes.toString('utf8'));
      }
      entries.push({ path: asset.path, vendor: asset.vendor, sha256: asset.sha256, category, reason, paths });
    }
    return entries;
  } finally {
    await input.close();
  }
}

export async function resolveWindowsAudit(audit, electronDist, nodeDist) {
  if (audit.format !== 'rph-win-x64-audit/v1') return audit;
  const expected = new Map([
    ['dxil.dll', ['official-electron', electronDist]],
    ['electron.exe', ['official-electron', electronDist]],
    ['node.exe', ['standard-node', nodeDist]],
  ]);
  if (audit.auditedVendorBuildPaths !== undefined || !Array.isArray(audit.assets) || audit.assets.length !== expected.size)
    throw Error('Windows 运行时审计须完整，不能混用两种格式');
  const auditedVendorBuildPaths = [];
  for (const asset of audit.assets) {
    const source = expected.get(asset.path);
    if (!source || source[0] !== asset.vendor || !Array.isArray(asset.approvals) || !asset.approvals.length)
      throw Error('Windows 运行时审计缺项或来源不匹配');
    expected.delete(asset.path);
    auditedVendorBuildPaths.push(...await readApprovals(join(source[1], asset.path), asset));
  }
  return { auditedDynamicImports: audit.auditedDynamicImports, auditedVendorBuildPaths };
}
