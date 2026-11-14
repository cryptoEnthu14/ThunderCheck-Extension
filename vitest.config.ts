import { defineConfig } from 'vitest/config';

export default defineConfig({
  define: { __API_BASE__: JSON.stringify('https://thunderlaunch.fun') },
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
  },
});
