import { configuredProviders } from "@/lib/providers";
import { createTRPCRouter, protectedProcedure } from "@/trpc/init";

export const modelsRouter = createTRPCRouter({
  providers: protectedProcedure.query(() => configuredProviders()),
});
