require('dotenv').config({ quiet: true });

const app = require('./src/app');
const { ensureSchema } = require('./src/config/migrate');

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
  // Runs after listen so a slow or unreachable database never delays startup.
  ensureSchema().catch((err) => console.error('Schema check failed:', err.message));
});
