import './load-env';
import { buildApp } from './app';
import { getConfig } from './lib/config';

const { PORT } = getConfig();
const app = buildApp();
app.listen({ port: PORT, host: '0.0.0.0' }).catch((err) => {
  app.log.error(err);
  process.exit(1);
});
