import { defineCommand } from '@rsc-kit/core/commands'
import { database } from '@/db'
import { runSchedule } from '@/site/schedule'

// homeport runs this when the schedule may have work: after a save, and at
// the next date the last run named (src/site/schedule.ts).
export const description = 'Show the pages whose date came, and say when the next one is'

export default defineCommand(async () => {
  try {
    await runSchedule()
  } finally {
    await database().$client.close()
  }
})
