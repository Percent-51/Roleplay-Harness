/** Decode complete log lines, keeping unfinished bytes separate for each pipe. */
export function captureUtf8Output(stream, append) {
  let chunks = [];
  stream.on('data', chunk => {
    let start = 0;
    for (let end = chunk.indexOf(10); end >= 0; end = chunk.indexOf(10, start)) {
      chunks.push(chunk.subarray(start, end + 1));
      append(Buffer.concat(chunks).toString('utf8'));
      chunks = []; start = end + 1;
    }
    if (start < chunk.length) chunks.push(chunk.subarray(start));
  });
  stream.once('end', () => {
    if (chunks.length) append(Buffer.concat(chunks).toString('utf8'));
    chunks = [];
  });
}
