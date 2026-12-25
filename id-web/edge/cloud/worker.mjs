import { DurableObject } from 'cloudflare:workers';
import base from '../worker.mjs';
import { createAuthApi } from './api.mjs';
import { IdentityStore } from './store.mjs';
import { now } from './providers.mjs';

export class AccountDirectory extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.store = new IdentityStore(ctx.storage);
    this.handle = createAuthApi(this.store, env);
  }

  async fetch(request) {
    if (await this.ctx.storage.getAlarm() === null) {
      await this.ctx.storage.setAlarm(Date.now() + 60 * 60 * 1000);
    }
    return this.handle(request);
  }

  async alarm() {
    this.store.sweep(now());
    if (this.store.row(`SELECT 1 FROM sessions UNION ALL SELECT 1 FROM flows UNION ALL SELECT 1 FROM limits
      UNION ALL SELECT 1 FROM studio_assets WHERE staged_until>unixepoch() LIMIT 1`)) {
      await this.ctx.storage.setAlarm(Date.now() + 60 * 60 * 1000);
    }
  }
}

export default base;
