import '@testing-library/jest-dom';
import { vi } from 'vitest';

// Provide a default fetch mock if a test doesn't override it
if (!globalThis.fetch) {
  globalThis.fetch = vi.fn();
}
