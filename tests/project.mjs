import { webkit, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
const b = await webkit.launch()
try {
  const p = await b.newPage({ viewport: { width: 390, height: 844 } })
  await p.goto('http://127.0.0.1:4317/#' + readFileSync('.data/token', 'utf8'))
  await p.getByRole('button', { name: 'Check project' }).click()
  await p.getByRole('button', { name: 'Run project check' }).click()
  await expect(p.locator('dialog h3')).toContainText('Complete', { timeout: 180000 })
  for (const name of ['Chromium', 'WebKit']) {
    await p.getByRole('button', { name, exact: true }).click()
    const img = p.getByRole('img', { name: name.toLowerCase() + ' project screenshot' })
    await expect.poll(() => img.evaluate((el) => el.naturalWidth)).toBe(1440)
    await p.screenshot({ path: '/tmp/result-' + name + '.png' })
    console.log('Rendered ' + name + ' preview')
  }
} finally {
  await b.close()
}
