import { defineConfig } from 'vitest/config';
import { fileURLToPath } from 'node:url';

export default defineConfig({
  resolve: {
    alias: {
      'react-native': fileURLToPath(new URL('./src/test/react-native.ts', import.meta.url)),
      'expo-secure-store': fileURLToPath(new URL('./src/test/native-stubs.ts', import.meta.url)),
      'lucide-react-native': fileURLToPath(new URL('./src/test/native-stubs.ts', import.meta.url)),
      'react-native-safe-area-context': fileURLToPath(new URL('./src/test/native-stubs.ts', import.meta.url)),
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['./src/test/setup.ts'],
  },
});
