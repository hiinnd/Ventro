import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    environment: 'node',
    env: {
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: '1025',
      SMTP_SECURE: 'false',
      SMTP_REQUIRE_TLS: 'false',
      SMTP_USER: '',
      SMTP_PASSWORD: '',
      SMTP_FROM: 'no-reply@ventro.test',
      PLATFORM_ADMIN_BOOTSTRAP_EMAIL: '',
    },
    include: ['test/**/*.integration.ts'],
    testTimeout: 60000,
    hookTimeout: 120000,
    fileParallelism: false,
  },
});
