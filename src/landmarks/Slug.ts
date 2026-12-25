// A landmark's folder name from its name, in Latin letters: lowercase a to
// z and digits joined by dashes ("Большой театр": "bolsoj-teatr"),
// numbered when taken. The editor turns a name to Latin with ICU's Any-Latin
// and strips the diacritics. ICU writes Cyrillic by ISO 9 ("Часовня":
// "Časovnâ", "casovna"), and the table below is ISO 9's, so a folder made
// here is named as the editor would name it. Other scripts keep what
// Unicode's decomposition leaves of them in Latin.

const iso9: Record<string, string> = {
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "e", ж: "z", з: "z", и: "i", й: "j", к: "k", л: "l", м: "m",
  н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "h", ц: "c", ч: "c", ш: "s", щ: "s", ъ: "",
  ы: "y", ь: "", э: "e", ю: "u", я: "a", і: "i", ї: "i", є: "e", ґ: "g", ў: "u", ј: "j", љ: "l", њ: "n", ћ: "c",
  ђ: "d", џ: "d", ѓ: "g", ќ: "k", ѕ: "z",
};

function latin(name: string): string {
  let out = "";
  for (const ch of name.toLowerCase()) out += iso9[ch] ?? ch;
  return out.normalize("NFD").replace(/\p{M}/gu, "");
}

export function slug(name: string, taken: Set<string>): string {
  const kept = [...latin(name)].filter((c) => (c >= "a" && c <= "z") || (c >= "0" && c <= "9") || c === " " || c === "-").join("");
  const words = kept.split(/[ -]+/).filter((w) => w !== "");
  const base = words.length === 0 ? "landmark" : words.join("-");
  let id = base, n = 2;
  while (taken.has(id)) id = `${base}-${n++}`;
  return id;
}
