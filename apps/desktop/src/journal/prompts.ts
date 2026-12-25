/** Questions for self-observation, offered on a blank page. One a day, with a "another one" option. */
export const PROMPTS = [
  "What took most of your attention today, and did it deserve it?",
  "When did you feel most like yourself today?",
  "What did your body tell you today that your mind ignored?",
  "Which conversation is still replaying in your head? Why that one?",
  "What did you avoid today? What would happen if you didn't?",
  "Name one thing you noticed that you'd usually walk past.",
  "What are you looking forward to, and what are you dreading?",
  "Where did your energy go up today? Where did it drop?",
  "What would you tell a friend who had your day?",
  "Which feeling showed up most often this week?",
  "What did you decide today without really deciding?",
  "What's one thing you want to remember about today a year from now?",
  "What story are you telling yourself about something that happened?",
  "Who did you think about today, and what did you feel when you did?",
  "What small thing went well that nobody saw?",
  "What are you holding on to that you could put down?",
  "When were you impatient today? What was underneath it?",
  "What did you learn about yourself from how you reacted to something?",
  "What would make tomorrow feel a little lighter?",
  "Describe where you are right now, using all five senses.",
  "What do you keep meaning to do? What's in the way?",
  "Which of today's thoughts would you like to argue with?",
  "What are you grateful for that you usually take for granted?",
  "What did you need today that you didn't ask for?",
  "If today had a title, what would it be?",
  "What are you proud of this week, however small?",
  "What drained you today, and what refilled you?",
  "Which habit served you today? Which one didn't?",
  "What's unresolved right now, and what's the next small step?",
  "How did you speak to yourself today? Would you speak that way to someone you love?",
] as const;

/** Today's prompt, stable through the day; `skip` moves to the next one. */
export function promptFor(date: Date, skip = 0): string {
  const day = Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000);
  return PROMPTS[(((day + skip) % PROMPTS.length) + PROMPTS.length) % PROMPTS.length]!;
}
