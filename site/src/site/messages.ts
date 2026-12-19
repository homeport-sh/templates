import { database } from '@/db'
import { messages } from '@/db/schema'

/** Keeps what a visitor sent with a contact form, for the admin's Messages. */
export async function keep({ name, email, message }: { name: string; email: string; message: string }): Promise<void> {
  await database()
    .insert(messages)
    .values({ name: name.trim(), email: email.trim().toLowerCase(), message: message.trim() })
}
