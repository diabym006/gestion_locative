const dotenv = require('dotenv');
const { z } = require('zod');

dotenv.config();

const envSchema = z.object({
  DATABASE_URL: z
    .string({ error: 'DATABASE_URL est requise' })
    .trim()
    .url('DATABASE_URL doit être une URL de connexion valide'),
  SESSION_SECRET: z
    .string({ error: 'SESSION_SECRET est requis' })
    .min(32, 'SESSION_SECRET doit contenir au moins 32 caractères'),
  WEBHOOK_SECRET: z
    .string({ error: 'WEBHOOK_SECRET est requis' })
    .trim()
    .min(1, 'WEBHOOK_SECRET ne peut pas être vide'),
  PBKDF2_ITERATIONS: z.coerce
    .number({ error: 'PBKDF2_ITERATIONS doit être un entier strictement positif' })
    .int('PBKDF2_ITERATIONS doit être un entier')
    .positive('PBKDF2_ITERATIONS doit être strictement positif')
    .default(600000),
  PORT: z.coerce
    .number({ error: 'PORT doit être un nombre entier valide' })
    .int('PORT doit être un entier')
    .min(1, 'PORT doit être compris entre 1 et 65535')
    .max(65535, 'PORT doit être compris entre 1 et 65535')
    .default(3000),
  NODE_ENV: z
    .enum(['development', 'production', 'test'], {
      error: 'NODE_ENV doit valoir development, production ou test',
    })
    .default('development'),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('Configuration environnement invalide :');
  for (const issue of parsed.error.issues) {
    const key = issue.path.length > 0 ? issue.path.join('.') : 'ENV';
    console.error(`  - ${key} : ${issue.message}`);
  }
  process.exit(1);
}

module.exports = Object.freeze(parsed.data);
