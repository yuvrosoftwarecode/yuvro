/**
 * Safe clean-up of a spoken answer for what the learner SEES (chat bubble, interview transcript, report).
 * Mirrors yhub-backend-api/mockinterviews/ai_interview/transcript_cleaner.py exactly (same rules, same
 * test cases); the backend applies it before Alex and the scorer and keeps the raw text separately.
 * Removes only: standalone hesitation sounds (uh, um, umm, er, erm, hmm, ah - not "uh-huh"/"mhm"),
 * ", you know," between commas, accidental repeats ("the the"), cut-off word starts ("de- developed").
 * Code (fenced blocks, code-looking lines) is never changed. Only-fillers input is returned unchanged.
 */
const FILLER = "(?:u+h+|u+h*m+|e+r+m+|er|h+m+|hm|a+h+)";
const KEEP_REPEATS = new Set(["that", "had", "is", "no", "yes", "very", "so", "bye", "really", "many", "much", "ha", "go", "knock"]);
const NUMBER_WORDS = new Set(["zero", "oh", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"]);
const CODE_LINE =
  /[;{}`]|==|=>|!=|\(\)|^\s*(def|class|return|import|from|for|while|if|elif|else|function|const|let|var|public|private|select|insert|update|delete|create|alter|drop)\b.*[(=:;,*]/i;
const START_FILLER = new RegExp(`(^|[.!?]\\s+)(?:${FILLER}(?![\\w'-])[,.…]?\\s*)+(?=\\S)`, "gi");
const COMMA_FILLER = new RegExp(`\\s*,\\s*${FILLER}(?![\\w'-])\\s*,\\s*`, "gi");
const FILLER_ANY = new RegExp(`(?<![\\w'-])\\s*${FILLER}(?![\\w'-])\\s*,?`, "gi");
const YOU_KNOW = /\s*,\s*you know\s*,\s*/gi;
const REPEAT = /\b([A-Za-z]+)(?:[ \t]*,?[ \t]+\1\b)+/gi;
const FRAGMENT = /\b([A-Za-z]{1,6})-\s+(\1[A-Za-z]+)\b/gi;

function cleanLine(line: string): string {
  let text = line;
  text = text.replace(FRAGMENT, (_m, _a, full) => full);
  text = text.replace(YOU_KNOW, " ");
  text = text.replace(COMMA_FILLER, " ");
  text = text.replace(START_FILLER, (_m, pre) => `${pre}\u0000`);
  text = text.replace(FILLER_ANY, " ");
  text = text.replace(REPEAT, (m, word: string) =>
    KEEP_REPEATS.has(word.toLowerCase()) || NUMBER_WORDS.has(word.toLowerCase()) ? m : word
  );
  text = text.replace(/\u0000\s*(\S)/g, (_m, c: string) => c.toUpperCase()).replace(/\u0000/g, "");
  text = text.replace(/\s+([,.!?;:])/g, "$1");
  text = text.replace(/,\s*([,.!?])/g, "$1");
  text = text.replace(/^[\s,.;:]+/, "");
  text = text.replace(/[ \t]{2,}/g, " ");
  return text.trim();
}

export function cleanSpokenAnswer(text: string): string {
  if (!text || !text.trim()) return text || "";
  const lines = text.split("\n");
  // A multi-line answer with code in it (coding round) is never changed.
  if (lines.length > 1 && lines.some((l) => l.trim().startsWith("```") || CODE_LINE.test(l) || /^( {2,}|\t)\S/.test(l)))
    return text.trim();
  let inFence = false;
  const out = text.split("\n").map((line) => {
    if (line.trim().startsWith("```")) {
      inFence = !inFence;
      return line;
    }
    return inFence || CODE_LINE.test(line) ? line : cleanLine(line);
  });
  const cleaned = out.join("\n").trim();
  return /[A-Za-z0-9]/.test(cleaned) ? cleaned : text.trim();
}
