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
