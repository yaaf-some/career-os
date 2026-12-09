import { createApp } from './app';
import { runDiscoveryTick } from './discovery';
import type { Env } from './env';

const app = createApp();

export default {
  fetch: (request, env, ctx) => app.fetch(request, env, ctx),
  scheduled: (event, env, ctx) => ctx.waitUntil(runDiscoveryTick(env, event.cron, new Date(event.scheduledTime))),
} satisfies ExportedHandler<Env>;
