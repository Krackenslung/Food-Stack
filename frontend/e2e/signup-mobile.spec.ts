import { expect, test } from '@playwright/test'

const VIEWPORT = { width: 390, height: 844 }

for (const theme of ['light', 'dark'] as const) {
  for (const lang of ['en', 'es'] as const) {
    test(`signup fits a 390px viewport (${theme}, ${lang})`, async ({ page }) => {
      await page.setViewportSize(VIEWPORT)
      await page.addInitScript(
        ([themeValue, langValue]) => {
          localStorage.setItem('foodstack-theme', themeValue)
          localStorage.setItem('foodstack-lang', langValue)
        },
        [theme, lang],
      )
      await page.goto('/signup')

      const first = page.locator('input[autocomplete="given-name"]')
      const last = page.locator('input[autocomplete="family-name"]')
      await expect(first).toBeVisible()
      await expect(last).toBeVisible()

      // No horizontal overflow, and both name fields sit side by side inside the viewport.
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth)
      expect(scrollWidth).toBeLessThanOrEqual(VIEWPORT.width)
      const a = await first.boundingBox()
      const b = await last.boundingBox()
      expect(a).not.toBeNull()
      expect(b).not.toBeNull()
      expect(a!.x).toBeGreaterThanOrEqual(0)
      expect(b!.x + b!.width).toBeLessThanOrEqual(VIEWPORT.width)
      expect(b!.x).toBeGreaterThanOrEqual(a!.x + a!.width)
      expect(Math.abs(a!.y - b!.y)).toBeLessThan(2)

      // Keyboard order: first name, then last name.
      await first.focus()
      await expect(first).toBeFocused()
      await page.keyboard.press('Tab')
      await expect(last).toBeFocused()
    })
  }
}
