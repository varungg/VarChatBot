/**
 * Seed script — creates a test tenant for local development.
 * Run from project root: node packages/db/src/seeds/seed.js
 */

require('dotenv').config({ path: require('path').resolve(__dirname, '../../../../.env') });

const { Pool } = require('pg');
const crypto = require('crypto');

const SHOP_DOMAIN = 'test.myshopify.com';
const ALGORITHM = 'aes-256-gcm';

function encrypt(plaintext) {
  const key = process.env.ENCRYPTION_KEY;
  if (!key || key.length < 32) throw new Error('ENCRYPTION_KEY must be at least 32 chars');
  const keyBuf = Buffer.from(key.slice(0, 32));
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv(ALGORITHM, keyBuf, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

async function seed() {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });

  try {
    // Upsert test tenant
    const encryptedToken = encrypt('test-access-token');
    const webhookSecret = crypto.randomBytes(32).toString('hex');

    await pool.query(
      `INSERT INTO tenants (shop_domain, access_token, webhook_secret, plan, status, settings, widget_origin)
       VALUES ($1, $2, $3, 'pro', 'active', $4, 'localhost')
       ON CONFLICT (shop_domain) DO UPDATE
         SET access_token = EXCLUDED.access_token,
             status = 'active',
             updated_at = NOW()`,
      [
        SHOP_DOMAIN,
        encryptedToken,
        webhookSecret,
        JSON.stringify({
          tone: 'friendly',
          language: 'en',
          persona: 'helpful assistant',
          primaryColor: '#3b82f6',
          greeting: 'Hi! How can I help you today?',
        }),
      ]
    );

    console.log(`✅ Test tenant created: ${SHOP_DOMAIN}`);
    console.log(`\n👉 Open the dashboard at:`);
    console.log(`   http://localhost:3000/dashboard?shop=${SHOP_DOMAIN}`);
    console.log(`   http://localhost:3000/sources?shop=${SHOP_DOMAIN}`);
  } catch (err) {
    console.error('❌ Seed failed:', err.message);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

seed();
