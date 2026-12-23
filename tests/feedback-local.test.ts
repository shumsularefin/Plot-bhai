import { afterEach, beforeEach, expect, it, vi } from 'vitest';

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv('VITE_FEEDBACK_API', undefined as unknown as string);
});
afterEach(() => {
  vi.unstubAllEnvs();
  localStorage.clear();
});

const address = async () => (await import('../src/ui/feedback/client')).FEEDBACK_API;

it('sends nothing from a copy of the site on localhost', async () => {
  expect(location.hostname).toBe('localhost');
  expect(await address()).toBe('');
});

it('can be switched on there', async () => {
  localStorage.setItem('plot-bhai-feedback-local', '1');
  expect(await address()).toMatch(/^https:/);
});
