/** FNV-1a a 32 bit, in esadecimale: identità di contenuto per cache e id di proposta, non sicurezza. */
export const hash = (s: string): string => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0");
};
