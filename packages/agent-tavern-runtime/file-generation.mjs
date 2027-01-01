// Portable readers backed by bytes alone have no file identity and must always read in full.
export function fileGeneration(fs, filename) {
  if (typeof fs.statSync !== 'function') return undefined;
  const stat = fs.statSync(filename, { bigint: true });
  return [stat.dev, stat.ino, stat.birthtimeNs, stat.ctimeNs, stat.mtimeNs, stat.size].join(':');
}
