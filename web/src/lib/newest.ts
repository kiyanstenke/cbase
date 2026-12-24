/** For a list that is asked again before the last answer is there: the answers may arrive in any order. Call it with every question; what
 *  it returns says, once the answer is there, whether it may be shown — not when the answer to a later question already was. */
export function newest(): () => () => boolean {
  let asked = 0, shown = 0;
  return () => {
    const own = ++asked;
    return () => {
      if (own < shown) return false;
      shown = own;
      return true;
    };
  };
}

/** For a value that is asked again AND changed on the spot (a title from the event stream): an answer that was on its way when the change
 *  was made may not know it yet. `asked()` with every question; what it returns gives the answer with those changes made to it. */
export function changesSince<T>(): { asked: () => (answer: T) => T; made: (change: (value: T) => T) => void } {
  const open = new Set<((value: T) => T)[]>();
  return {
    asked: () => {
      const changes: ((value: T) => T)[] = [];
      open.add(changes);
      return (answer) => { open.delete(changes); return changes.reduce((value, change) => change(value), answer); };
    },
    made: (change) => { for (const changes of open) changes.push(change); },
  };
}
