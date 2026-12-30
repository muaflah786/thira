/** A new draft gets its address after the first save. Keeping its key stable stops the editor from remounting mid-sentence. */
let n = 0;
const born = new Map<string, string>();
export const composeKey = (id?: string) => (id ? (born.get(id) ?? id) : 'new-' + n);
export const bornHere = (id: string) => {
  born.set(id, 'new-' + n);
  n++;
};
