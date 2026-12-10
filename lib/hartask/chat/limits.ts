/**
 * Limits the browser needs to know as well as the server. Kept apart from the
 * loop, which imports the database, so the chat component can use them without
 * pulling the server into its bundle.
 */

/** A message longer than this is a paste of something, not a question. */
export const MAX_MESSAGE_LENGTH = 20_000;
