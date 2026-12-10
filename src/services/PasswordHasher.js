const crypto = require('node:crypto');
const { promisify } = require('node:util');

const pbkdf2Async = promisify(crypto.pbkdf2);

const SCHEME = 'pbkdf2';
const DIGEST = 'sha256';
const SALT_BYTES = 16;
const KEY_LENGTH = 32;
const DEFAULT_ITERATIONS = 600000;

class PasswordHasher {
  /**
   * @param {object} [options]
   * @param {number} [options.iterations] Nombre d'itérations PBKDF2 (lu par défaut depuis PBKDF2_ITERATIONS)
   */
  constructor(options = {}) {
    const rawIterations =
      options.iterations !== undefined ? options.iterations : process.env.PBKDF2_ITERATIONS;
    const parsed = Number(rawIterations);

    if (rawIterations !== undefined && rawIterations !== '') {
      if (!Number.isInteger(parsed) || parsed <= 0) {
        throw new Error('PBKDF2_ITERATIONS doit être un entier strictement positif');
      }
      this.iterations = parsed;
    } else {
      this.iterations = DEFAULT_ITERATIONS;
    }
  }

  /**
   * Hache un mot de passe avec un sel aléatoire de 16 octets via PBKDF2-HMAC-SHA256.
   * Format : pbkdf2$sha256$iterations$selBase64$hashBase64
   * @param {string} password
   * @returns {Promise<string>}
   */
  async hash(password) {
    if (typeof password !== 'string' || password.length === 0) {
      throw new TypeError('Le mot de passe doit être une chaîne non vide');
    }

    const salt = crypto.randomBytes(SALT_BYTES);
    const derivedKey = await pbkdf2Async(password, salt, this.iterations, KEY_LENGTH, DIGEST);

    return `${SCHEME}$${DIGEST}$${this.iterations}$${salt.toString('base64')}$${derivedKey.toString('base64')}`;
  }

  /**
   * Vérifie un mot de passe par rapport à une empreinte stockée en temps constant.
   * Retourne false si le format est invalide.
   * @param {string} password
   * @param {string} stored
   * @returns {Promise<boolean>}
   */
  async verify(password, stored) {
    if (typeof password !== 'string' || password.length === 0) {
      return false;
    }

    const parsed = PasswordHasher._parse(stored);
    if (!parsed) {
      return false;
    }

    const derivedKey = await pbkdf2Async(
      password,
      parsed.salt,
      parsed.iterations,
      parsed.hash.length,
      DIGEST
    );

    if (derivedKey.length !== parsed.hash.length) {
      return false;
    }

    return crypto.timingSafeEqual(derivedKey, parsed.hash);
  }

  /**
   * Indique si l'empreinte stockée doit être recalculée (format invalide ou itérations obsolètes).
   * @param {string} stored
   * @returns {boolean}
   */
  needsRehash(stored) {
    const parsed = PasswordHasher._parse(stored);
    if (!parsed) {
      return true;
    }
    return parsed.iterations !== this.iterations;
  }

  /**
   * Effectue un calcul PBKDF2 factice pour égaliser le temps de réponse lorsqu'un compte n'existe pas.
   * @param {string} password
   * @returns {Promise<void>}
   */
  async verifyDummy(password) {
    const input = typeof password === 'string' && password.length > 0 ? password : 'dummy-password';
    const dummySalt = Buffer.alloc(SALT_BYTES);
    await pbkdf2Async(input, dummySalt, this.iterations, KEY_LENGTH, DIGEST);
  }

  /**
   * Parse et valide le format "pbkdf2$sha256$iterations$selBase64$hashBase64".
   * @param {string} stored
   * @returns {{ iterations: number, salt: Buffer, hash: Buffer } | null}
   */
  static _parse(stored) {
    if (typeof stored !== 'string') {
      return null;
    }

    const parts = stored.split('$');
    if (parts.length !== 5) {
      return null;
    }

    const [scheme, digest, iterStr, saltB64, hashB64] = parts;
    if (scheme !== SCHEME || digest !== DIGEST) {
      return null;
    }

    if (!/^\d+$/.test(iterStr)) {
      return null;
    }
    const iterations = Number.parseInt(iterStr, 10);
    if (!Number.isSafeInteger(iterations) || iterations <= 0) {
      return null;
    }

    if (!saltB64 || !hashB64) {
      return null;
    }

    const salt = Buffer.from(saltB64, 'base64');
    const hash = Buffer.from(hashB64, 'base64');

    if (
      salt.length !== SALT_BYTES ||
      hash.length !== KEY_LENGTH ||
      salt.toString('base64') !== saltB64 ||
      hash.toString('base64') !== hashB64
    ) {
      return null;
    }

    return { iterations, salt, hash };
  }
}

module.exports = PasswordHasher;
