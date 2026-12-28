"use server";

import { eventsEnabled, eventsPausedMessage } from "@/lib/events-switch";
import { facilitiesBlocker } from "@/lib/event-rules";
import { or } from "drizzle-orm";
import { ACTIVE_STATUSES } from "@/lib/constants";
import { addSteps } from "@/lib/event-automation";
import { stepsInput } from "@/lib/event-timing";
import { drawing,fit,attachLayout } from "@/lib/room-layout";
import { randomUUID, randomBytes } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { isStaff } from "@/lib/queries";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { inventoryScope,MAX_COUNT } from "@/lib/inventory";
import { verifiedInventory,listItems } from "@/lib/inventory-data";
import { pools,poolKey,setBooking } from "@/lib/reservations";
import { requireTab } from "@/lib/auth";
import { isValidDate } from "@/lib/dates";
import { briefInput, generateBrief } from "@/lib/event-brief";
import { aiConfigured } from "@/lib/nameplate";
import { alertVersion } from "@/lib/event-alerts";
import { toE164, smsConfigured } from "@/lib/sms";
import { SeriesError,distribute,taskPayload,seriesId } from "@/lib/event-series";
import { schedule, snapshot } from "@/lib/event-plans";
import { saveManual } from "@/lib/manual-events";
import { str, type ActionState } from "@/lib/form";
import { saveDocument, removeStored } from "@/lib/uploads";
import { insertWorkOrders } from "@/lib/work-orders";

const { eventPlans: p, calendarEvents: c, eventTasks: t, users, workOrders: w } = schema;
const valid = (s: string) => z.uuid().safeParse(s).success;
class Invalid extends Error { }
const stale = "This event changed. Refresh Events and try again.";

export async function updateEvent(id: string, key: string, op: string, _: ActionState, fd: FormData): Promise<ActionState> {
  if (!eventsEnabled) return { error: eventsPausedMessage };
  const session=await requireTab("calendar");
  const { org, user, hidden, home } = session;
  const orgId = org.id;
  const db = await getDb();
  if (!valid(id) || typeof key !== "string") return { error: stale };
  let generated;
  if (op === "brief") {
    if (home || user.role !== "admin" || !aiConfigured()) return {error:"AI briefs require a local admin and an AI connection."};
    const data=await schedule(orgId,db);
    const e=data.current.get(key), plan=data.byKey.get(key);
    if(!e || (id!==e.id && id!==plan?.id)) return {error:stale};
    const jobs=data.tasksByPlan.get(plan?.id??"")??[], a=schema.asanaItems;
    const rows=jobs.length ? await db.select().from(a).where(and(eq(a.orgId,orgId),inArray(a.taskId,jobs.flatMap(t=>t.copiedFrom?[t.id,t.copiedFrom]:[t.id])))) : [];
    const sources=jobs.flatMap(j=>{
      const source=rows.find(r=>r.taskId===j.id) ?? rows.find(r=>r.taskId===j.copiedFrom);
      return source?[{task:j.id,notes:source.approval?.notes??source.data.notes}]:[];
    });
    const input=briefInput(e,org.timezone,plan?.details??{},jobs,sources,plan?.id);
    if(input.hash!==str(fd,"hash")) return {error:stale};
    const diagrams=(plan?.details.files??[]).filter(f=>fd.getAll("diagram").includes(f.storedName));
    try { generated=await generateBrief(orgId,input,diagrams); }
    catch(err){return {error:err instanceof Error && ["file","limit"].includes(err.message) ? "Check the diagrams. Use up to five readable files, 15 MB total and 80,000 characters of notes." : "Couldn’t read this event. Try again. Your previous brief is unchanged."};}
  }
  const brief=generated;
  const ref = str(fd, "ref");
  const title = str(fd, "title", 200);
  const due = str(fd, "due");
  const assignedToId = str(fd, "owner") || null;
  if (["task", "edit", "order"].includes(op)) {
    if (!title) return { error: "Enter a title." };
    if (due && !isValidDate(due)) return { error: "Choose a valid date." };
    if (assignedToId) {
      if (!valid(assignedToId)) return { error: "Choose a team member." };
      const [owner] = await db.select().from(users).where(and(eq(users.id, assignedToId), eq(users.orgId, orgId), eq(users.active, true), isStaff));
      if (!owner || owner.role === "staff" && owner.hiddenTabs.includes(op === "order" ? "work-orders" : "calendar")) return { error: "Choose someone with access to this screen." };
    }
  }
  let file;
  if (op === "file" || (op==="layout"&&str(fd,"floor")==="upload")) {
    try { file = await saveDocument(orgId, fd.get("file")); }
    catch { return { error: "Choose a PDF, JPEG, PNG or WebP up to 15 MB." }; }
    if (!file) return { error: "Choose a file." };
  }
  const upload = file;
  let target = "";
  const owned = and(eq(p.orgId, orgId), eq(p.key, key));
  const live = and(eq(c.orgId, orgId), eq(c.key, key));
  try {
    target = await db.transaction(async tx => {
      const [event] = await tx.select().from(c).where(live).for("share");
      if (event?.id === id) {
        await tx.insert(p).values({ orgId, ...snapshot(event) }).onConflictDoNothing();
      }
      const [plan] = await tx.select().from(p).where(owned).for("update");
      if (!plan || (id !== plan.id && id !== event?.id)) throw new Invalid(stale);
      const d = plan.details;
      const where = and(owned, eq(p.id, plan.id));
      if (op === "reconnect") {
        if (event || !valid(ref) || user.role !== "admin") throw new Invalid(stale);
        const [next] = await tx.select().from(c).where(and(eq(c.orgId, orgId), eq(c.id, ref))).for("share");
        if (!next || await tx.$count(p, and(eq(p.orgId, orgId), eq(p.key, next.key)))) throw new Invalid("Choose an event without an existing plan.");
        await tx.update(p).set(snapshot(next)).where(where);
        return plan.id;
      }
      if (!event) throw new Invalid(stale);
      const values = { title, category: str(fd,"category",60)||null, assignedToId, due: due || null, teardown: str(fd, "phase") === "teardown" };
      const spread=(payload:import("@/db/schema").SeriesPayload)=>distribute(tx,event,org.timezone,fd,payload);
      if (fd.get("myDay")==="1") {
        if(!valid(ref)||!["done","file","note","order"].includes(op))throw new Invalid(stale);
        const [mine]=await tx.select({id:t.id}).from(t).where(and(eq(t.orgId,orgId),eq(t.planId,plan.id),eq(t.id,ref),eq(t.assignedToId,user.id),eq(t.done,false))).for("update");
        if(!mine)throw new Invalid("This assignment changed. Refresh My Day.");
      }
      if (["task","order","link","share","timeline","reserve","alerts","note","file"].includes(op)||op==="done"&&str(fd,"done")!=="yes") delete d.facilitiesHidden;
      switch (op) {
        case "hide": case "restore": {
          if (user.role!=="admin" || home) throw new Invalid("Only an administrator here can change event visibility.");
          if (op==="restore") {delete d.facilitiesHidden; break;}
          const jobs=await tx.select({done:t.done}).from(t).where(and(eq(t.orgId,orgId),or(eq(t.planId,plan.id),inArray(t.id,d.sharedTasks??[]))));
          const orders=await tx.select({id:w.id}).from(w).where(and(eq(w.orgId,orgId),inArray(w.status,ACTIVE_STATUSES),inArray(w.id,d.orders??[])));
          const problem=facilitiesBlocker(d,jobs,new Set(orders.map(o=>o.id)));
          if(problem) throw new Invalid(problem);
          d.facilitiesHidden=true;
          break;
        }
        case "timeline":{
          if(event.allDay)throw new Invalid("Choose a timed event for a schedule.");
          let input;
          try{input=JSON.parse(str(fd,"steps",10000));}catch{throw new Invalid("Check the schedule.");}
          const result=stepsInput.safeParse(input);
          if(!result.success)throw new Invalid("Choose tasks with a title and 0–1440 minutes.");
          for(const owner of new Set(result.data.map(s=>s.owner))){
            if(!owner)continue;
            const [person]=await tx.select().from(users).where(and(eq(users.orgId,orgId),eq(users.active,true),eq(users.id,owner),isStaff));
            if(!person||person.role==="staff"&&person.hiddenTabs.includes("calendar"))throw new Invalid("Select an active calendar team member.");
          }
          await addSteps(tx,plan,result.data);
          await spread({kind:"timeline",steps:result.data});
          break;
        }
        case "layout":{
          if((d.layout?.version??"")!==str(fd,"version"))throw new Invalid("Another person changed this layout. Reload before saving.");
          let raw;
          try{raw=JSON.parse(str(fd,"drawing",160000));}catch{throw new Invalid("Check the layout and try again.");}
          const parsed=drawing.safeParse(raw);
          if(!parsed.success)throw new Invalid("Name your layout and add 1–400 objects.");
          const floorId=str(fd,"floor");
          let floor=upload?{storedName:upload.storedName,filename:upload.filename}:d.files?.find(f=>f.storedName===floorId);
          if(floorId&&!floor){
            const from=str(fd,"from");
            if(!valid(from))throw new Invalid(stale);
            const [source]=await tx.select().from(p).where(and(eq(p.orgId,orgId),eq(p.id,from)));
            floor=source?.details.layout?.floor;
            if(!floor||floor.storedName!==floorId)throw new Invalid("The source floor plan changed. Reload it first.");
          }
          const layout={...parsed.data,pieces:parsed.data.pieces.map(x=>fit(x)),version:randomUUID(),floor};
          attachLayout(d,layout);
          await spread({kind:"layout",layout});
          break;
        }
        case "removeLayout":
          if(!d.layout||d.layout.version!==ref||user.role!=="admin")throw new Invalid(stale);
          delete d.layout;break;
        case "reserve":case "release":{
          const gate=await verifiedInventory(tx,inventoryScope(session));
          if(!gate) throw new Invalid("Inventory access required.");
          const key=str(fd,"pool");
          const existing=d.equipment?.find(b=>poolKey(b)===key);
          if(JSON.stringify(existing??null)!==str(fd,"previous")) throw new Invalid("This reservation changed. Refresh before editing.");
          if(op==="release"){
            if(!existing)throw new Invalid(stale);
            setBooking(d,{...existing,quantity:0});
            break;
          }
          const pool=pools(await listItems(tx,gate),gate.buildings).find(p=>p.key===key);
          if(!pool||pool.unit!==str(fd,"unit"))throw new Invalid("Inventory changed. Choose an approved item and building again.");
          const quantity=Number(str(fd,"quantity")),before=Number(str(fd,"before")),after=Number(str(fd,"after"));
          if(!Number.isInteger(quantity)||quantity<1||quantity>MAX_COUNT||[before,after].some(m=>!Number.isInteger(m)||m<0||m>1440))throw new Invalid("Use a whole quantity and 0–1440 minutes for each buffer.");
          const booking={item:pool.item,building:pool.building,quantity,before,after,unit:pool.unit};
          setBooking(d,booking);
          await spread({kind:"equipment",booking});
          break;
        }
        case "stopRule": {
          if(!valid(ref)||user.role!=="admin") throw new Invalid(stale);
          const r=schema.eventRules;
          const [rule]=await tx.select().from(r).where(and(eq(r.id,ref),eq(r.orgId,orgId)));
          if(rule?.payload.kind==="equipment"&&!inventoryScope(session))throw new Invalid("Inventory access required.");
          await tx.delete(r).where(and(eq(r.id,ref),eq(r.orgId,orgId),eq(r.series,seriesId(event))));
          break;
        }
        case "spread":{
          if(!valid(ref))throw new Invalid(stale);
          const [task]=await tx.select().from(t).where(and(eq(t.orgId,orgId),eq(t.planId,plan.id),eq(t.id,ref)));
          if(!task)throw new Invalid(stale);
          await spread(taskPayload(task,event,org.timezone,fd));break;
        }
        case "spreadNote":{
          const note=d.notes?.find(n=>n.id===ref);
          if(!note)throw new Invalid(stale);
          await spread({kind:"note",note});break;
        }
        case "spreadFile":{
          const file=d.files?.find(f=>f.storedName===ref);
          if(!file)throw new Invalid(stale);
          await spread({kind:"file",file});break;
        }
        case "brief":
          if(!brief) throw new Invalid(stale);
          d.brief=brief; break;
        case "clearBrief":
          if(user.role!=="admin") throw new Invalid(stale);
          delete d.brief; break;
        case "alerts": {
          if(user.role!=="admin" || home) throw new Invalid(stale);
          const question=str(fd,"question",300);
          const ready=fd.has("ready");
          if(!ready && !question){ delete d.alerts; break; }
          const staff=str(fd,"staff");
          if(!smsConfigured() || !valid(staff)) throw new Invalid("Select a staff member who agreed to texts.");
          const [person]=await tx.select().from(users).where(and(eq(users.orgId,orgId),eq(users.id,staff),eq(users.active,true),isStaff));
          if(!person?.smsConsentAt || !toE164(person.phone) || str(fd,"version")!==alertVersion(event,person,org)) throw new Invalid("Contact or event changed. Refresh before approving.");
          d.contact=person.name;
          d.phone=person.phone!;
          d.alerts={staff,version:str(fd,"version"),question,ready,code:d.alerts?.code??randomBytes(4).toString("hex").toUpperCase()};
          break;
        }
        case "contact":
          if(d.phone!==str(fd,"phone",50) || d.contact!==str(fd,"contact",120)) delete d.alerts;
          d.contact = str(fd, "contact", 120); d.phone = str(fd, "phone", 50); d.campus = str(fd, "campus", 100);
          if(d.contact||d.phone) await spread({kind:"contact",name:d.contact,phone:d.phone}); break;
        case "note": {
          const text = str(fd, "text");
          if (!text) throw new Invalid("Add a note first.");
          d.notes = [{ id: randomUUID(), text, by: user.name, at: new Date().toISOString() }, ...d.notes ?? []]; await spread({kind:"note",note:d.notes[0]}); break;
        }
        case "file":
          if (!upload) throw new Invalid("Choose a file.");
          d.files = [...d.files ?? [], { filename: upload.filename, storedName: upload.storedName }]; await spread({kind:"file",file:d.files.at(-1)!});break;
        case "task": {
          const [task]=await tx.insert(t).values({ ...values, orgId, planId: plan.id }).returning();
          await spread(taskPayload(task,event,org.timezone,fd)); break;
        }
        case "share": {
          if (!valid(ref)) throw new Invalid("Choose a task.");
          const [other] = await tx.select().from(t).where(and(eq(t.orgId, orgId), eq(t.id, ref)));
          if (!other || other.planId === plan.id) throw new Invalid("Choose another task.");
          d.sharedTasks = [...new Set([...(d.sharedTasks ?? []), ref])]; break;
        }
        case "unshare": d.sharedTasks = d.sharedTasks?.filter(x => x !== ref); break;
        case "edit": case "done": case "remove": {
          if (!valid(ref)) throw new Invalid(stale);
          const ownTask = and(eq(t.orgId, orgId), eq(t.id, ref), op==="done"&&d.sharedTasks?.includes(ref)?undefined:eq(t.planId, plan.id));
          if (op === "remove") {
            if (user.role !== "admin") throw new Invalid("Only admins can remove tasks.");
            await tx.delete(t).where(ownTask);
          } else {
            const minutes=str(fd,"minutes")!==""?Number(str(fd,"minutes")):null;
            if(minutes!==null&&(!Number.isInteger(minutes)||minutes<0||minutes>1440||event.allDay)) throw new Invalid("Enter 0–1440 minutes for a timed event.");
            const updated = await tx.update(t).set(op === "done" ? { done: str(fd, "done") === "yes" } : {...values,relativeMinutes:minutes,due:minutes===null?values.due:null}).where(ownTask).returning({ id: t.id });
            if (!updated.length) throw new Invalid(stale);
          }
          break;
        }
        case "order": case "link": case "unlink": {
          if (hidden.includes("work-orders")) throw new Invalid("Work order access required.");
          if (op === "unlink") { d.orders = d.orders?.filter(x => x !== ref); break; }
          let order = ref;
          if (op === "order") {
            const [created] = await insertWorkOrders(tx, org, user.role === "admin", [
              { title, source: "staff", createdById: user.id, assignedToId, dueDate: due || null, description: str(fd, "description") || null }
            ]);
            order = created.id;
          } else if (!valid(ref) || !(await tx.$count(w, and(eq(w.orgId, orgId), eq(w.id, ref))))) throw new Invalid("Choose a work order.");
          d.orders = [...new Set([...(d.orders ?? []), order])]; await spread({kind:"order",id:order}); break;
        }
        default: throw new Invalid("Unknown event action.");
      }
      await tx.update(p).set({ ...snapshot(event), details: d }).where(where);
      return plan.id;
    });
  } catch (error) {
    if (upload) await removeStored(orgId, upload.storedName);
    if (error instanceof Invalid||error instanceof SeriesError) return { error: error.message };
    throw error;
  }
  revalidatePath("/events", "layout");
  revalidatePath("/dashboard");
  if(["reserve","release","reconnect"].includes(op))revalidatePath("/inventory");
  if (op === "order") revalidatePath("/work-orders");
  if(op==="hide"||op==="restore")return {ok:op==="hide"?"Hidden from facilities.":"Restored."};
  if(fd.get("myDay")==="1")return {ok:op==="order"?"Work order linked to the event.":"Saved."};
  if(op==="done" && fd.get("calendarView")==="1") return {};
  if(op==="timeline")redirect("/events/"+target+"#setup");
  if(op==="layout")redirect("/events/"+target+"?room=1#room");
  redirect("/events/" + target + (["reserve","release"].includes(op)?"?equipment=1#equipment":""));
}

export async function saveManualEvent(id: string | null, _: ActionState, fd: FormData): Promise<ActionState> {
  if (!eventsEnabled) return { error: eventsPausedMessage };
  const { org } = await requireTab("calendar");
  if (id !== null && !valid(id)) return { error: stale };
  const result = await saveManual(await getDb(), org, id, {
    count:Number(str(fd,"count")||1),interval:Number(str(fd,"interval"))||7,
    title: str(fd, "title", 200), date: str(fd, "date"), start: str(fd, "start"), end: str(fd, "end"),
    overnight: fd.has("overnight"), allDay: fd.has("allDay"), campus: str(fd, "campus", 100),
    location: str(fd, "location", 200), description: str(fd, "description"),
  });
  if ("error" in result) return { error: result.error };
  revalidatePath("/events", "layout");
  revalidatePath("/dashboard");
  revalidatePath("/inventory");
  redirect("/events/" + result.planId);
}
