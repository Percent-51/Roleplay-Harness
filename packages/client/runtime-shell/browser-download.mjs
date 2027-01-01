/** Keep the Blob alive while the browser takes ownership of the requested download. */
export function deliverBrowserDownload({ bytes, contentType, filename }) {
  const url = URL.createObjectURL(new Blob([bytes], { type: contentType }));
  const link = document.createElement('a'); link.href = url; link.download = filename;
  try { document.body.append(link); link.click(); }
  catch (error) { URL.revokeObjectURL(url); throw error; }
  finally { link.remove(); }
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return { delivered: true };
}
