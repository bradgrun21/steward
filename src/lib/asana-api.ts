import { eventsEnabled, eventsPausedMessage } from "./events-switch";
import type { AsanaData, AsanaConnection } from "@/db/schema";
import { decrypt } from "./secrets";

export class AsanaError extends Error { }
export const gid = (value: string) => /^\d{1,32}$/.test(value);

// Parse identifiers only. Never send credentials to a pasted address.
export function asanaId(input: string, type: "project" | "task" = "task") {
  if (gid(input)) return input;
  try {
    const url = new URL(input);
    if (url.origin !== "https://app.asana.com") return "";
    const parts = url.pathname.split("/").filter(Boolean);
    const i = parts.lastIndexOf(type);
    const value = i >= 0 ? parts[i + 1] : parts[0] === "0" ? parts[type === "task" ? 2 : 1] : "";
    return value && gid(value) ? value : "";
  } catch { return ""; }
}
type Person = { gid: string; name: string };
type Task = Person & {
  notes: string; completed: boolean; due_on: string | null; assignee: Person | null;
  workspace: Person; projects: Person[]; created_at: string;
};
type Story = { resource_subtype: string; created_by: Person | null; text: string };
const fields = "gid,name,notes,completed,due_on,assignee.gid,assignee.name,workspace.gid,projects.gid,projects.name,created_at";
type Query = Record<string, string>;

export function api(token: string) {
  async function request<T>(path: string, params: Query = {}, method = "GET", body?: object) {
    if (!eventsEnabled) throw new AsanaError(eventsPausedMessage);
    const url = new URL("https://app.asana.com/api/1.0/" + path);
    url.search = new URLSearchParams(params).toString();
    const response = await fetch(url, {
      method, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(12000),
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: body ? JSON.stringify({ data: body }) : undefined,
    }).catch(() => { throw new AsanaError("Asana did not respond. Refresh before retrying."); });
    if (!response.ok) throw new AsanaError(response.status === 401 ? "Reconnect with a valid Asana token."
      : response.status === 429 ? "Asana rate limit reached. Try again later."
        : [402,403].includes(response.status) && path.endsWith("/search") ? "Collaborator search needs Asana advanced search. Use project or assignee instead."
          : "Asana could not access this resource (" + response.status + "). Check the ID and permissions.");
    return await response.json() as { data: T; next_page?: { offset: string } | null };
  }
  function normalize(t: Task, workspace: string): AsanaData {
    if (!gid(t.gid) || t.workspace?.gid !== workspace || typeof t.completed !== "boolean") throw new AsanaError("Task is outside the selected workspace or inaccessible.");
    return {
      title: t.name?.slice(0, 200) || "Untitled task", due: t.due_on || null, notes: (t.notes || "").slice(0, 12000),
      projectIds: (t.projects || []).map(p => p.gid).sort(), assigneeId: t.assignee?.gid || "",
      completed: t.completed, assignee: t.assignee?.name || "", projects: (t.projects || []).map(p => p.name)
    };
  }
  async function task(id: string, workspace: string) {
    if (!gid(id)) throw new AsanaError("Paste an Asana task link or numeric ID.");
    const t = (await request<Task>("tasks/" + id, { opt_fields: fields })).data;
    if (t.gid !== id) throw new AsanaError("Unexpected task ID.");
    return normalize(t, workspace);
  }
  async function comments(id: string) {
    const { data } = await request<Story[]>("tasks/" + id + "/stories", { limit: "100", opt_fields: "resource_subtype,text,created_by.name" });
    return data.filter(s => s.resource_subtype === "comment_added").slice(-10).map(s => ({ by: s.created_by?.name || "Asana", text: (s.text || "").slice(0, 3000) }));
  }
  async function discover(c: AsanaConnection, source: "assignee" | "project" | "following", person?:string) {
    const { workspace, rules } = c;
    const search = source === "following";
    const path = search ? "workspaces/" + workspace + "/tasks/search" : "tasks";
    const query: Query = { limit: "100", opt_fields: fields };
    if (search) Object.assign(query, { "followers.any": person ?? c.actor, completed: "false", sort_by: "created_at", sort_ascending: "false" });
    else {
      query.completed_since = "now";
      if (source === "project") query.project = rules.project;
      else Object.assign(query, { workspace, assignee: person ?? rules.assignee });
    }
    const rows = new Map<string, AsanaData>();
    for (let page = 0; page < 5; page++) {
      const { data, next_page } = await request<Task[]>(path, query);
      for (const t of data) if (!t.completed) rows.set(t.gid, normalize(t, workspace));
      if (search && data.length === 100) query["created_at.before"] = data[99].created_at;
      else if (next_page?.offset) query.offset = next_page.offset;
      else return { rows, more: false };
    }
    return { rows, more: true };
  }
  return {
    async directory(workspace: string) {
      if (!gid(workspace)) throw new AsanaError("Check workspace.");
      const people: Person[] = [];
      const params: Query = {limit:"100",opt_fields:"gid,name"};
      for(let n=0;n<10;n++){
        const result=await request<Person[]>("workspaces/"+workspace+"/users",params);
        people.push(...result.data.map(({gid,name})=>({gid,name})));
        if(!result.next_page?.offset)break;
        params.offset=result.next_page.offset;
      }
      return people.sort((a,b)=>a.name.localeCompare(b.name));
    },
    me: async () => (await request<Person & { workspaces: Person[] }>("users/me", { opt_fields: "gid,name,workspaces.name" })).data,
    task, comments, discover,
    async send(id: string, action: "complete" | "reopen" | "comment", text: string) {
      if (!gid(id)) throw new AsanaError("Invalid task ID.");
      if (action === "comment") await request("tasks/" + id + "/stories", {}, "POST", { text });
      else await request("tasks/" + id, {}, "PUT", { completed: action === "complete" });
    }
  };
}
export function client(c: AsanaConnection) { return api(decrypt(c.secret)); }
