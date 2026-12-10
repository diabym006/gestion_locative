const PasswordHasher = require('../src/services/PasswordHasher');

describe('PasswordHasher', () => {
  // Nombre d'itérations réduit pour des tests unitaires rapides
  const TEST_ITERATIONS = 1000;
  const hasher = new PasswordHasher({ iterations: TEST_ITERATIONS });

  test('génère un hash au format attendu avec un sel de 16 octets', async () => {
    const stored = await hasher.hash('MotDePasseTresSecurise123!');
    const parts = stored.split('$');

    expect(parts).toHaveLength(5);
    expect(parts[0]).toBe('pbkdf2');
    expect(parts[1]).toBe('sha256');
    expect(parts[2]).toBe(String(TEST_ITERATIONS));
    expect(Buffer.from(parts[3], 'base64')).toHaveLength(16);
    expect(Buffer.from(parts[4], 'base64')).toHaveLength(32);
  });

  test('produit un hash différent à chaque appel pour le même mot de passe', async () => {
    const password = 'MemeMotDePasseLongEtRobuste!';
    const hash1 = await hasher.hash(password);
    const hash2 = await hasher.hash(password);

    expect(hash1).not.toBe(hash2);
    await expect(hasher.verify(password, hash1)).resolves.toBe(true);
    await expect(hasher.verify(password, hash2)).resolves.toBe(true);
  });

  test('vérifie correctement un bon mot de passe et rejette un mauvais mot de passe', async () => {
    const stored = await hasher.hash('SecretLocative2026!');

    await expect(hasher.verify('SecretLocative2026!', stored)).resolves.toBe(true);
    await expect(hasher.verify('MauvaisMotDePasse2026!', stored)).resolves.toBe(false);
    await expect(hasher.verify('', stored)).resolves.toBe(false);
  });

  test('rejette les formats invalides sans lever d’exception', async () => {
    const valid = await hasher.hash('MotDePasseValide123!');
    const [, , , validSalt, validHash] = valid.split('$');

    const invalidFormats = [
      null,
      undefined,
      '',
      'sans-separateur',
      'pbkdf2$sha256$1000$trop-peu',
      `pbkdf2$sha256$1000$${validSalt}$${validHash}$extra`,
      `bcrypt$sha256$1000$${validSalt}$${validHash}`,
      `pbkdf2$sha512$1000$${validSalt}$${validHash}`,
      `pbkdf2$sha256$0$${validSalt}$${validHash}`,
      `pbkdf2$sha256$-100$${validSalt}$${validHash}`,
      `pbkdf2$sha256$abc$${validSalt}$${validHash}`,
      `pbkdf2$sha256$1000$sel_invalide!$${validHash}`,
      `pbkdf2$sha256$1000$${Buffer.from('court').toString('base64')}$${validHash}`,
      `pbkdf2$sha256$1000$${validSalt}$${Buffer.from('hash-court').toString('base64')}`,
    ];

    for (const bad of invalidFormats) {
      await expect(hasher.verify('MotDePasseValide123!', bad)).resolves.toBe(false);
    }
  });

  test('needsRehash détecte un changement d’itérations ou un format invalide', async () => {
    const stored = await hasher.hash('MotDePasseValide123!');
    expect(hasher.needsRehash(stored)).toBe(false);

    const strongerHasher = new PasswordHasher({ iterations: 2000 });
    expect(strongerHasher.needsRehash(stored)).toBe(true);
    expect(hasher.needsRehash('format-invalide')).toBe(true);
  });

  test('lit PBKDF2_ITERATIONS depuis l’environnement par défaut', () => {
    const prev = process.env.PBKDF2_ITERATIONS;
    process.env.PBKDF2_ITERATIONS = '12345';
    try {
      const envHasher = new PasswordHasher();
      expect(envHasher.iterations).toBe(12345);
    } finally {
      if (prev === undefined) {
        delete process.env.PBKDF2_ITERATIONS;
      } else {
        process.env.PBKDF2_ITERATIONS = prev;
      }
    }
  });
});
