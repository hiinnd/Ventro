/** Bound streamed bytes before decoding, including chunked and multibyte JSON bodies. */
export async function bodyBuffer(request: Request, max: number) {
  if (Number(request.headers.get('content-length')) > max) return;
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const parts: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      await reader.cancel();
      return;
    }
    parts.push(value);
  }
  return new Uint8Array(Buffer.concat(parts));
}
