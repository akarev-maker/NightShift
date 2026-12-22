import { readFileSync } from 'node:fs'
import { chromium, webkit, expect } from '@playwright/test'
for (const [engine, width, height] of [
  [chromium, 1366, 900],
  [webkit, 390, 844],
  [chromium, 320, 720],
  [webkit, 800, 1000],
]) {
  const b = await engine.launch()
  try {
    const p = await b.newPage({ viewport: { width, height } })
    p.setDefaultTimeout(4000)
    p.on('pageerror', (e) => console.error(e))
    await p.goto('http://127.0.0.1:4417/#' + readFileSync('.data/test/token', 'utf8'))
    const btn = (name) => p.getByRole('button', { name, exact: true })
    await btn('Queue task').waitFor()
    await p.evaluate(() => document.fonts.ready)
    await p.screenshot({ path: '/tmp/dashboard' + width + '.png', fullPage: true })
    await expect.poll(() => p.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    // Test browsers cannot receive notifications, so the button has to explain what to do.
    await btn('Notify me').click()
    await expect(p.locator('dialog p').first()).toContainText(/notifications/i)
    await btn('Close').click()
    await btn('Check project').click()
    await btn('Close').click()
    await btn('Auto routing').click()
    await p.getByRole('checkbox').first().click()
    await btn('Close').click()
    await p.getByLabel('Codex model').selectOption('custom')
    await p.getByLabel('Model ID').fill('test-model')
    await btn('Save model').click()
    await expect(p.getByLabel('Codex model')).toHaveValue('test-model')
    for (const agent of ['Claude Code', 'Codex', 'Antigravity']) {
      const effort = p.getByLabel(agent + ' effort')
      await effort.selectOption('medium')
      await expect(effort).toHaveValue('medium')
    }
    await btn('Run options').click()
    await p.getByLabel('Start time').fill('2031-06-01T22:00')
    await btn('Done').click()
    await p.getByLabel('Task prompt').fill('Check scheduling ' + width)
    await btn('Queue task').click()
    await btn('Cancel task').click()
    await btn('History').click()
    await expect(p.locator('.task').first()).toContainText('Cancelled')
    await p.locator('.task').first().click()
    await expect(p.locator('dialog h3')).toContainText('Cancelled')
    await btn('Close').click()
    console.log(engine.name(), width, 'pass')
  } finally {
    await b.close()
  }
}
