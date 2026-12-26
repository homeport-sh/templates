import { currentUser } from '@/auth'
import { answer } from '@/mcp/server'

// Where an AI app a team member connected works on the site (src/mcp).
// homeport.yaml lists /mcp under protect:, so homeport's edge asks it for a
// key and tells the app whose it is, as at /admin.
export async function POST(request: Request) {
  const user = await currentUser()
  if (!user) return new Response('Connect this address from your AI app.\n', { status: 401 })
  return answer(request, user)
}
