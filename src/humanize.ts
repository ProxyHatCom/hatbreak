import type { Page } from "patchright";

/**
 * Best-effort human-like interaction to satisfy behavioral bot checks (reCAPTCHA
 * v3 scoring, Turnstile non-interactive, DataDome behavior). Cheap and safe: a
 * few mouse moves, a wheel scroll, and small random pauses. Never throws.
 */
export async function humanize(page: Page): Promise<void> {
  try {
    const width = 1366;
    const height = 768;
    for (let i = 0; i < 3; i++) {
      const x = Math.floor(Math.random() * width);
      const y = Math.floor(Math.random() * height);
      await page.mouse.move(x, y, { steps: 5 + Math.floor(Math.random() * 12) });
      await page.waitForTimeout(120 + Math.floor(Math.random() * 240));
    }
    await page.mouse.wheel(0, 200 + Math.floor(Math.random() * 500));
    await page.waitForTimeout(150 + Math.floor(Math.random() * 300));
  } catch {
    // Behavioral signals are a bonus, never a hard requirement.
  }
}
