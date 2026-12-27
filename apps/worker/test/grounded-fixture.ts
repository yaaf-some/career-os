/** Synthetic fixture shared by existing Node/Miniflare/browser tests and standalone workerd. */
import { makeClient } from './api-helpers';
import { seedGroundedRoutes } from './grounded-fixture-core';

export * from './grounded-fixture-core';

export async function seedGrounded(database?: D1Database) {
  const worker = await makeClient({ database });
  const db = database ?? worker.db.asD1();
  return { worker, db, ...(await seedGroundedRoutes(db, worker)) };
}
