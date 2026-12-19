// Must be the first import of the entry point: loads apps/api/.env before config or Prisma read
// process.env. Real environment variables always win over the file.
import { loadEnv } from '../prisma/env';

loadEnv();
