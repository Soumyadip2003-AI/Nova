import {  createTRPCRouter } from '../init';
import { backendRouter } from '@/modules/projects/server/backend-router';
import { envRouter } from '@/modules/projects/server/env-router';
import { extensionsRouter } from '@/modules/projects/server/extensions-router';
import { messagesRouter } from '@/modules/messages/server/procedures';
import { modelsRouter } from '@/modules/models/server/procedures';
import { projectsRouter } from '@/modules/projects/server/procedures';
import { publishRouter } from '@/modules/projects/server/publish-router';
import { sandboxRouter } from '@/modules/projects/server/sandbox-router';
import { teamRouter } from '@/modules/projects/server/team-router';
import { usageRouter } from '@/modules/usage/server/procedures';
export const appRouter = createTRPCRouter({
  backend: backendRouter,
  env: envRouter,
  extensions: extensionsRouter,
  messages:messagesRouter,
  models: modelsRouter,
  projects:projectsRouter,
  publish: publishRouter,
  sandbox: sandboxRouter,
  team: teamRouter,
  usage: usageRouter,
});
// export type definition of API
export type AppRouter = typeof appRouter;