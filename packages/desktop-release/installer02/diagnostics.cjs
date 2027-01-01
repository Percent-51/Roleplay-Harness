'use strict';

// Also embedded by value in the portable starter and Electron main. Only for
// diagnostics: never route save files, usage data or operation receipts here.
function desktopDiagnostics(fs, path, dataRoot, pid) {
  let directory = path.join(dataRoot, 'logs');
  try {
    fs.mkdirSync(directory, { recursive: true });
    const entry = fs.lstatSync(directory);
    if (entry.isSymbolicLink() || !entry.isDirectory() ||
        fs.realpathSync(directory).toLowerCase() !== directory.toLowerCase()) directory = undefined;
  } catch {
    directory = undefined;
  }
  const file = directory && path.join(directory, 'main-' + pid + '.jsonl');
  let available = Boolean(file);
  function log(event, details = {}) {
    if (!available) return;
    try {
      const entry = fs.lstatSync(file, { throwIfNoEntry: false });
      if (entry && (!entry.isFile() || entry.nlink !== 1 || entry.size >= 1024 * 1024)) {
        available = false;
        return;
      }
      fs.appendFileSync(file, JSON.stringify({ time: Date.now(), event, ...details }) + '\n');
    } catch {
      available = false;
    }
  }
  return { directory, log, get available() { return available; } };
}
module.exports = desktopDiagnostics;
