import type { Language } from "@/lib/preferences";

const INDONESIAN = /\b(yang|dan|atau|untuk|dengan|dari|pada|dalam|adalah|tidak|harus|oleh)\b/gi;
const ENGLISH = /\b(the|and|or|for|with|from|of|in|is|are|not|must|by)\b/gi;

/** The language an answer was written in, judged by its most common small words. */
export function languageOf(text: string): Language {
  const count = (words: RegExp) => text.match(words)?.length ?? 0;
  return count(ENGLISH) > count(INDONESIAN) ? "en" : "id";
}

const QUESTION_WORDS: Record<Language, { small: Set<string>; topic: Set<string> }> = {
  id: {
    small: words(`apa apakah apabila bagaimana bagaimanakah berapa berapakah siapa siapakah kapan
      kapankah dimana mana manakah mengapa kenapa yang dan atau untuk dengan dari pada dalam adalah
      tidak harus oleh di ke itu ini saya kami kita bisa boleh dapat wajib perlu jika kalau agar
      akan sudah belum ada saja antara tentang bagi serta sebagai jelaskan sebutkan tolong`),
    topic: words(`sertifikat sertifikasi bersertifikat produk usaha pelaku bahan makanan minuman
      syarat persyaratan ketentuan aturan peraturan biaya cara masa berlaku penyelia lembaga jasa
      sembelih penyembelihan hewan obat kosmetik kewajiban sanksi lama daftar label luar negeri`),
  },
  en: {
    small: words(`what who how when where which why is are was were do does did can could must should
      will would the a an and or for with from of in on to by if there it its my i we you they not
      need have has any this that be about long much many explain list tell`),
    topic: words(`certificate certificates certification certified product products business food
      drink beverage requirement requirements rule rules regulation regulations cost fee fees valid
      validity supervisor ingredient ingredients material materials slaughter slaughterhouse medicine
      cosmetics penalty penalties foreign apply register registration exempt process deadline`),
  },
};

function words(list: string) {
  return new Set(list.split(/\s+/));
}

/**
 * The language of a question, or null when its words don't tell. Small words count double: they
 * show the language of the sentence, also when it names a term from the other language.
 */
export function questionLanguage(question: string): Language | null {
  const score = { id: 0, en: 0 };
  for (const word of question.toLowerCase().match(/\p{L}+/gu) ?? []) {
    for (const language of ["id", "en"] as const) {
      if (QUESTION_WORDS[language].small.has(word)) score[language] += 2;
      else if (QUESTION_WORDS[language].topic.has(word)) score[language] += 1;
    }
  }
  if (score.id === score.en) return null;
  return score.id > score.en ? "id" : "en";
}
