/*
 * Things that count as using the journal although nobody touches the screen.
 * Each call only postpones the automatic lock, so anything that gets stuck
 * still ends in a locked journal.
 */
export const PLAYING = "journal:playing";
export const ADDING = "journal:adding";

/** A video is playing. */
export const markPlaying = () => window.dispatchEvent(new Event(PLAYING));
/** Another piece of a video was stored. Also holds off the lock for a hidden window. */
export const markAdding = () => window.dispatchEvent(new Event(ADDING));
