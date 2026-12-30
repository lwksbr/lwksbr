// Every name is stored in Proper Case, however it was typed. Used by functions/api/students.js,
// which also saves the names entered on the Class Accounts page.

const KNOWN = new Set(["GMCKS", "MCKS", "LWKS", "PH", "MG", "GS", "BNI", "FB"]); // always in capitals
const SMALL = new Set(["of", "the", "with", "and", "for", "in", "at", "to", "on", "by"]);
const WORD = /(?<![\p{L}\p{M}\p{N}])\p{L}[\p{L}\p{M}'’]*/gu; // not the "rd" of 3rd

function properWord(word) {
  if (/^(Mc|Mac|De|La|Le|Van|Fitz)\p{Lu}\p{Ll}+$/u.test(word)) return word; // McDonald, DeSouza
  return word.toLowerCase().replace(/^(\p{L}['’])?\p{L}/u, (start) => start.toUpperCase()); // D'Souza, but Asha's
}

/** A person's name: "ASHA devi" becomes "Asha Devi". Initials typed in capitals, as in "SK Das", are kept. */
export function properName(name) {
  const mixed = name !== name.toUpperCase();
  return name.replace(WORD, (word, at) => mixed && /^[B-DF-HJ-NP-TV-XZ]{2,3}$/.test(word) && name[at + word.length] !== "." ? word : properWord(word));
}

/** The name of a course, place or reference: small words stay small, and short forms such as MCKS stay in capitals. */
export function properTitle(name) {
  const mixed = name !== name.toUpperCase();
  return name.replace(WORD, (word, at) => {
    if (KNOWN.has(word.toUpperCase()) || (mixed && /^\p{Lu}{2,5}$/u.test(word) && !SMALL.has(word.toLowerCase()))) return word.toUpperCase();
    return at > 0 && SMALL.has(word.toLowerCase()) ? word.toLowerCase() : properWord(word);
  });
}
