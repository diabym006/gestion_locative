/**
 * Faux client Prisma en mémoire pour les tests des biens et contrats.
 * Il interprète les clauses `where` utilisées par nos modèles (égalité, AND, OR,
 * contains, relation `property`), ce qui permet de tester les VRAIS modèles et la
 * VRAIE politique d'accès sans MySQL.
 */

let db;

function seed() {
  db = {
    user: [
      { id: 1, nom: 'Gestionnaire Un', email: 'gest1@test.ml', role: 'GESTIONNAIRE' },
      { id: 2, nom: 'Gestionnaire Deux', email: 'gest2@test.ml', role: 'GESTIONNAIRE' },
      { id: 3, nom: 'Propriétaire A', email: 'proprioa@test.ml', role: 'PROPRIETAIRE' },
      { id: 4, nom: 'Propriétaire B', email: 'propriob@test.ml', role: 'PROPRIETAIRE' },
      { id: 5, nom: 'Locataire A', email: 'loca@test.ml', role: 'LOCATAIRE' },
      { id: 6, nom: 'Locataire B', email: 'locb@test.ml', role: 'LOCATAIRE' },
    ],
    property: [
      { id: 1, ownerId: 3, managerId: 1, adresse: 'Rue A ACI 2000', ville: 'Bamako', type: 'Appartement', loyer: 150000, statut: 'LOUE', createdAt: new Date('2026-12-01') },
      { id: 2, ownerId: 4, managerId: 2, adresse: 'Rue B Kati', ville: 'Kati', type: 'Maison', loyer: 90000, statut: 'LIBRE', createdAt: new Date('2026-12-02') },
      { id: 3, ownerId: 3, managerId: 1, adresse: 'Rue C Hamdallaye', ville: 'Bamako', type: 'Studio', loyer: 60000, statut: 'LIBRE', createdAt: new Date('2026-12-03') },
    ],
    lease: [
      { id: 1, propertyId: 1, tenantId: 5, dateDebut: new Date('2026-01-01'), dateFin: new Date('2026-12-31'), loyer: 150000, caution: 300000, statut: 'ACTIF' },
    ],
    payment: [
      {
        id: 1,
        leaseId: 1,
        montant: 150000,
        periode: new Date().toISOString().slice(0, 7),
        statut: 'PAYE',
        transactionId: 'transaction-passee',
        createdAt: new Date(),
        paidAt: new Date(),
      },
    ],
    receipt: [],
    auditLog: [],
  };
}

const nextId = (table) => db[table].reduce((max, r) => Math.max(max, r.id), 0) + 1;
const find = (table, id) => db[table].find((r) => r.id === id);

function match(table, rec, where) {
  if (!where) return true;
  return Object.entries(where).every(([key, value]) => {
    if (key === 'AND') return value.every((w) => match(table, rec, w));
    if (key === 'OR') return value.some((w) => match(table, rec, w));
    if (table === 'lease' && key === 'property') return match('property', find('property', rec.propertyId), value);
    if (table === 'payment' && key === 'lease') return match('lease', find('lease', rec.leaseId), value);
    if (table === 'receipt' && key === 'payment') return match('payment', find('payment', rec.paymentId), value);
    if (value && typeof value === 'object' && !(value instanceof Date)) {
      if ('contains' in value) return String(rec[key]).toLowerCase().includes(String(value.contains).toLowerCase());
      if ('equals' in value) return rec[key] === value.equals;
      return false;
    }
    return rec[key] === value;
  });
}

const publicUser = (id) => {
  const u = find('user', id);
  return u ? { id: u.id, nom: u.nom, email: u.email } : null;
};

/** Ajoute les relations dont les vues ont besoin. */
function withRelations(table, rec) {
  if (!rec) return null;
  const copy = { ...rec };
  if (table === 'property') {
    copy.owner = publicUser(rec.ownerId);
    copy.manager = rec.managerId ? publicUser(rec.managerId) : null;
    copy.leases = db.lease.filter((l) => l.propertyId === rec.id).map((l) => ({ ...l, tenant: publicUser(l.tenantId) }));
  }
  if (table === 'lease') {
    const p = find('property', rec.propertyId);
    copy.property = p ? { ...p, owner: publicUser(p.ownerId) } : null;
    copy.tenant = publicUser(rec.tenantId);
    copy.payments = db.payment
      .filter((payment) => payment.leaseId === rec.id)
      .map((payment) => ({
        ...payment,
        receipt: db.receipt.find((receipt) => receipt.paymentId === payment.id) || null,
      }));
  }
  if (table === 'payment') {
    copy.lease = withRelations('lease', find('lease', rec.leaseId));
    copy.receipt = db.receipt.find((receipt) => receipt.paymentId === rec.id) || null;
  }
  if (table === 'receipt') {
    copy.payment = withRelations('payment', find('payment', rec.paymentId));
  }
  if (table === 'auditLog') {
    copy.user = rec.userId ? publicUser(rec.userId) : null;
  }
  return copy;
}

function sortBy(rows, orderBy) {
  const rules = Array.isArray(orderBy) ? orderBy : orderBy ? [orderBy] : [];
  return [...rows].sort((a, b) => {
    for (const rule of rules) {
      const [field, dir] = Object.entries(rule)[0];
      if (a[field] < b[field]) return dir === 'asc' ? -1 : 1;
      if (a[field] > b[field]) return dir === 'asc' ? 1 : -1;
    }
    return a.id - b.id;
  });
}

function delegate(table) {
  return {
    findMany: async ({ where, orderBy, skip = 0, take } = {}) => {
      const rows = sortBy(db[table].filter((r) => match(table, r, where)), orderBy);
      return rows.slice(skip, take ? skip + take : undefined).map((r) => withRelations(table, r));
    },
    findFirst: async ({ where } = {}) => withRelations(table, db[table].find((r) => match(table, r, where))),
    findUnique: async ({ where } = {}) => withRelations(table, db[table].find((r) => match(table, r, where))),
    count: async ({ where } = {}) => db[table].filter((r) => match(table, r, where)).length,
    create: async ({ data }) => {
      const rec = { id: nextId(table), createdAt: new Date(), ...data };
      db[table].push(rec);
      return { ...rec };
    },
    upsert: async ({ where, create, update }) => {
      let rec = db[table].find((item) => match(table, item, where));
      if (rec) {
        Object.assign(rec, update);
      } else {
        rec = { id: nextId(table), createdAt: new Date(), ...create };
        db[table].push(rec);
      }
      return withRelations(table, rec);
    },
    update: async ({ where, data }) => {
      const rec = find(table, where.id);
      if (!rec) throw new Error('Enregistrement introuvable');
      Object.assign(rec, data);
      return { ...rec };
    },
    updateMany: async ({ where, data }) => {
      const rows = db[table].filter((r) => match(table, r, where));
      rows.forEach((r) => Object.assign(r, data));
      return { count: rows.length };
    },
    delete: async ({ where }) => {
      const index = db[table].findIndex((r) => r.id === where.id);
      const [rec] = db[table].splice(index, 1);
      return rec;
    },
  };
}

const prisma = {
  user: delegate('user'),
  property: delegate('property'),
  lease: delegate('lease'),
  payment: delegate('payment'),
  receipt: delegate('receipt'),
  auditLog: delegate('auditLog'),
  $queryRaw: async () => [],
  $transaction: async (arg) => (typeof arg === 'function' ? arg(prisma) : Promise.all(arg)),
};

seed();

module.exports = {
  prisma,
  seed,
  get db() {
    return db;
  },
};
