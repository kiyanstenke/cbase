// The window of rows a virtual list draws (spec "Datei-Viewer": "Load anyway" up to 20 MiB — hundreds of thousands of lines or rows must
// not each become an element). Pure: rows of one fixed height; from the scroll position and the visible height the first and the end
// index, with a margin above and below so a fast scroll does not show gaps.

export type RowWindow = { start: number; end: number; top: number; total: number };

export function rowWindow(scrollTop: number, height: number, rowHeight: number, count: number, overscan = 20): RowWindow {
  const total = count * rowHeight;
  if (count <= 0 || rowHeight <= 0) return { start: 0, end: 0, top: 0, total: 0 };
  const first = Math.floor(Math.max(0, scrollTop) / rowHeight);
  const visible = Math.ceil(Math.max(0, height) / rowHeight) + 1;
  const start = Math.max(0, Math.min(count - 1, first - overscan));
  const end = Math.min(count, first + visible + overscan);
  return { start, end: Math.max(start, end), top: start * rowHeight, total };
}

/** The lines of a text ("\r\n" and "\n"); a final line break gives no empty last line. */
export function splitLines(text: string): string[] {
  const lines = text.split(/\r?\n/);
  if (lines.length > 1 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}
