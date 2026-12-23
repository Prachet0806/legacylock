const COMMON = /password|passphrase|passwort|qwerty|asdfgh|letmein|welcome|iloveyou|admin|monkey|dragon|football|legacylock|legacy|vault|secret|family/g;

const LEVELS = [
  { min: 18, label: "Strong", width: "w-full" },
  { min: 14, label: "Good", width: "w-3/4" },
  { min: 9, label: "Fair. Add another word or two.", width: "w-1/2" },
];
const WEAK = { label: "Weak. Try four or more unrelated words.", width: "w-1/4" };

/**
 * Rough strength: the length that is left once the easily guessed parts are taken out.
 * shortcut: knows only a few English words and simple runs; use a real estimator if this must block weak ones.
 */
export function passphraseStrength(pass: string): { label: string; width: string } {
  const lower = pass.toLowerCase();
  // Read p@ssw0rd as password before looking for common words.
  const words = lower.replace(/@/g, "a").replace(/0/g, "o").replace(/\$/g, "s");
  let score = pass.length;
  for (const [word] of words.matchAll(COMMON)) score -= word.length - 1;
  for (let i = 2; i < lower.length; i++) {
    const step = lower.charCodeAt(i) - lower.charCodeAt(i - 1);
    // Runs such as 1234, cba and aaaa add nothing after their first two characters.
    if (Math.abs(step) <= 1 && step === lower.charCodeAt(i - 1) - lower.charCodeAt(i - 2)) score--;
  }
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((kind) => kind.test(pass)).length;
  if (kinds >= 3) score += 3;
  return LEVELS.find((level) => score >= level.min) ?? WEAK;
}
