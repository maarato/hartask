'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { deleteConversation } from '@/lib/hartask/repositories/chat';

/**
 * Deleting a conversation removes only the conversation. Whatever the chat
 * changed on the board stays changed, and its events stay in the history —
 * those were never the conversation's to take back.
 */
export async function deleteConversationAction(formData: FormData): Promise<void> {
  const id = Number(formData.get('id'));
  if (Number.isInteger(id) && id > 0) deleteConversation(id);

  revalidatePath('/chat');
  // Deleting the conversation on screen leaves nothing to show at its URL.
  if (formData.get('current') === '1') redirect('/chat');
}
