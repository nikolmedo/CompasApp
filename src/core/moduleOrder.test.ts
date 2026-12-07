import { describe, expect, it, vi } from 'vitest'

// The app loads groove.ts before automation.ts (the store imports groove), and groove.ts imports automation.ts. A
// top-level line in automation.ts that reads a constant of groove.ts then throws and the page never starts.
describe('module order', () => {
  it('loads groove.ts first, as the app does, without reading its constants too early', async () => {
    vi.resetModules()
    const groove = await import('./groove')
    const automation = await import('./automation')
    expect(automation.MAX_LANE_POINTS).toBe(groove.GROOVE_STEPS * automation.AUTOMATION_GRID)
  })
})
