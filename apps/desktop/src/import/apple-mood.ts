import type { Mood } from "@journal/shared";

/*
 * Apple's export lists the feelings someone picked, but not where they put
 * the day on the scale from unpleasant to pleasant. This estimates it from
 * the words. Exports in other languages give no estimate.
 */
const GOOD = "amazed amused brave calm confident content excited grateful happy hopeful joyful passionate peaceful proud relieved satisfied".split(" ");
const BAD = "angry annoyed anxious ashamed disappointed discouraged disgusted drained embarrassed frustrated guilty hopeless irritated jealous lonely overwhelmed sad scared stressed worried".split(" ");
const NEUTRAL = ["indifferent", "surprised"];

export function estimateMood(feelings: string[]): Mood | null {
  const words = feelings.map((f) => f.toLowerCase());
  const count = (list: string[]) => words.filter((w) => list.includes(w)).length;
  const [good, bad] = [count(GOOD), count(BAD)];
  if (good + bad === 0) return count(NEUTRAL) ? "neutral" : null;
  const share = good / (good + bad);
  return share >= 0.8 ? "pleasant" : share > 0.55 ? "slightly-pleasant" : share >= 0.45 ? "neutral" : share > 0.2 ? "slightly-unpleasant" : "unpleasant";
}
