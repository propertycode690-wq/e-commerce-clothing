import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    testTimeout: 15000,
    fileParallelism: false,
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: 'mysql://root:@127.0.0.1:3307/e_commerce_test',
      JWT_ACCESS_SECRET: 'vitest-access-secret-minimum-32-characters-long',
      JWT_REFRESH_SECRET: 'vitest-refresh-secret-minimum-32-characters-long',
    },
  },
});
