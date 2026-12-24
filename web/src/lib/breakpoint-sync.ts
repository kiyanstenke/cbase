// The breakpoints of a running program, as it knows them: as started, then as taken. Changes go one after the other, so a refused one can
// go back to THIS state and not to what the margin showed before it, which may hold another refused change. iOS: Code/DebugPane.swift.
export class BreakpointSync {
  private known: Record<string, number[]> = {};
  private last: Promise<unknown> = Promise.resolve();

  started(all: Record<string, number[]>): void { this.known = { ...all }; }

  /** `post` sends the file's lines and says whether they were taken (`told`). → null then, otherwise the lines the program has. */
  change(file: string, lines: number[], post: () => Promise<boolean>): Promise<number[] | null> {
    const mine = this.last.then(post).then((taken) => {
      if (!taken) return this.known[file] ?? [];
      this.known[file] = lines;
      return null;
    });
    this.last = mine.catch(() => {});
    return mine;
  }
}
