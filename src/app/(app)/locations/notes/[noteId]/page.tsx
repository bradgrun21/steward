import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { deleteLocationNote } from "@/app/actions/capture";
import { ActionForm, Submit } from "@/components/action-form";
import { CaptureForm } from "@/components/capture-form";
import { Card, PageHeader } from "@/components/ui";
import { getDb, schema } from "@/db";
import { isUuid } from "@/lib/asset-lookup";
import { requireTab } from "@/lib/auth";
import { captureKind } from "@/lib/capture";
import { listMaps } from "@/lib/maps";
import { aiConfigured } from "@/lib/nameplate";
import { locationOptions } from "@/lib/queries";

export const metadata = { title: "Edit" };

export default async function EditNote({ params }: { params: Promise<{ noteId: string }> }) {
  const { org } = await requireTab("locations", "assets");
  const { noteId } = await params;
  if (!isUuid(noteId)) notFound();
  const db = await getDb();
  const [note] = await db
    .select()
    .from(schema.locationNotes)
    .where(and(eq(schema.locationNotes.id, noteId), eq(schema.locationNotes.orgId, org.id)));
  const kind = captureKind(note?.kind);
  if (!note || !kind) notFound();
  const locations = await locationOptions(org.id);
  return (
    <>
      <PageHeader title={note.title} subtitle={kind.name} back={{ href: `/locations/${note.locationId}`, label: locations.find((l) => l.id === note.locationId)?.name ?? "Location" }} />
      <Card className="p-5">
        <CaptureForm kindId={kind.id} item={note} locations={locations} maps={kind.pin ? await listMaps(org.id) : []} ai={aiConfigured()} />
      </Card>
      <ActionForm action={deleteLocationNote.bind(null, note.id)} className="mt-6">
        <Submit variant="link-danger" confirm="Delete this? Its photos go with it.">
          Delete this
        </Submit>
      </ActionForm>
    </>
  );
}
