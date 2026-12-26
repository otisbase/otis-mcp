/** Company endings and small words that people leave out when they say a name. */
const ENDINGS = new Set(["inc", "incorporated", "llc", "ltd", "limited", "corp", "corporation", "co", "company", "plc", "gmbh", "llp", "lp", "pllc", "pc"]);
const words = (name: string) => {
  const all = name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/['’.]/g, "").split(/[^\p{L}\p{N}]+/u).filter(w => w && w !== "the");
  while (all.length > 1 && ENDINGS.has(all[all.length - 1])) all.pop();
  return all;
};

/** Two spellings that may be one payee: the same name but for a company ending, or one the start of the other ("Priya" and "Priya Nair"). */
export function maySameName(a: string, b: string) {
  const [short, long] = [words(a), words(b)].sort((x, y) => x.length - y.length);
  return short.length > 0 && short.every((w, i) => w === long[i]);
}
/** Two different clients that are easy to mix up: they share their first word ("Vista Dental Care" and "Vista Dental Group"). */
export function easyToMixUp(a: string, b: string) {
  const [x] = words(a), [y] = words(b);
  return !!x && x === y && x.length > 2;
}
