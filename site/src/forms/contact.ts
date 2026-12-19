import * as z from 'zod'
import { defineBlueprint } from '@rsc-kit/press/forms'
import { shadcn } from '@rsc-kit/press/shadcn'
import { keep } from '@/site/messages'

// The contact block's form: checked in the browser and again on the server,
// with a hidden field that catches bots (the honeypot, on by default). What
// is sent is kept for the admin's Messages.
export const contact = defineBlueprint({
  name: 'contact',
  form: z.object({
    name: z.string().trim().min(1).max(200),
    email: z.email().max(254),
    message: z.string().trim().min(1).max(5000),
  }),
  fields: { name: { label: 'Name' }, email: { label: 'Email' }, message: { label: 'Message', type: 'textarea' } },
  theme: shadcn,
  submit: 'Send',
  done: 'Thanks for writing - we will reply by email.',
  handle: (values) => keep(values),
})
