import { env } from './config/env.js'; // must be first: validates environment
import { createApp } from './app.js';
import { connectDB } from './config/db.js';

const app = createApp();

try {
  await connectDB();
  app.listen(env.port, () => console.log(`AegisChain API listening on http://localhost:${env.port}`));
} catch (err) {
  console.error('Could not connect to MongoDB. Is mongod running?', err.message);
  process.exit(1);
}
