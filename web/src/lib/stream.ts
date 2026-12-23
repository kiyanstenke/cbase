// What a reconnected event stream has to fill in.
//
// The server sends the text of the running block along with "connected": everything the turn has streamed since its last stored
// block. A client that joined in the middle holds its END (the beginning is missing), one whose stream was down holds its BEGINNING
// (what was written in the gap is missing); without this the text went on mid-sentence as if nothing were missing.
//
// The only rule that counts: afterwards the text appears EXACTLY ONCE. Whatever does not fit this picture is NOT patched together.

/**
 * The text the open block holds after a "connected".
 * @param have   Text of the block so far.
 * @param server Text of the running block at the server.
 * @returns The whole text, or `null` if `have` belongs to ANOTHER block (its own was stored in the meantime).
 */
export function streamedText(have: string, server: string): string | null {
  // The end or the beginning is missing (or nothing): the server has the whole block.
  if (server.startsWith(have) || server.endsWith(have)) return server;
  // The client has MORE: the server's buffer was full. Its own text is right, only not complete.
  if (have.startsWith(server)) return have;
  return null;
}
