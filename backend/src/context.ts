import type { Database } from './db.ts';
import type { WebSocketHub } from './ws.ts';
import type { Secrets } from './crypto/secrets.ts';
import type { ChallengeStore } from './auth/operators.ts';
import type { AdminAuthConfig } from './auth/admin.ts';

/** Dependencias compartidas por las rutas. Se crean en app.ts; no hay singletons de módulo. */
export interface AppContext {
  readonly db: Database;
  readonly hub: WebSocketHub;
  readonly secrets: Secrets;
  readonly challenges: ChallengeStore;
  readonly adminAuth: AdminAuthConfig;
}
