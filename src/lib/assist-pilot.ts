import { z } from "zod";

const configuration = z.object({
  STEWARD_ASSIST_ENABLED: z.literal("true"),
  STEWARD_ASSIST_ORG_ID: z.uuid(),
  STEWARD_ASSIST_BUILDING_ID: z.uuid(),
  STEWARD_ASSIST_USER_IDS: z.string().transform((value) => value.split(",").map((id) => id.trim()))
    .pipe(z.array(z.uuid()).min(1)),
});

type Access = {
  user: { active: boolean; id: string; orgId: string };
  org: { id: string };
  home: object | null;
  hidden: readonly string[];
};

// Only pass a server session here. A site administrator viewing a client
// has a synthetic orgId and must not inherit the pilot by switching clients.
export function pilotScope(session: Access, env: Record<string, string | undefined> = process.env) {
  const config = configuration.safeParse(env);
  if (!config.success || session.home || !session.user.active ||
      session.hidden.includes("locations") || session.hidden.includes("assets")) return null;
  const { data } = config;
  if (session.org.id !== data.STEWARD_ASSIST_ORG_ID || session.user.orgId !== session.org.id ||
      !data.STEWARD_ASSIST_USER_IDS.includes(session.user.id)) return null;
  return { orgId: session.org.id, buildingId: data.STEWARD_ASSIST_BUILDING_ID };
}
