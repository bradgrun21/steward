import { updateEvent } from "@/app/actions/events";
import { ActionForm, Submit } from "./action-form";

export function EventVisibility({
  id,
  eventKey,
  hidden,
  title,
}: {
  id: string;
  eventKey: string;
  hidden: boolean;
  title: string;
}) {
  return (
    <ActionForm action={updateEvent.bind(null, id, eventKey, hidden ? "restore" : "hide")} className="text-sm">
      <Submit
        variant="secondary"
        confirm={
          hidden
            ? undefined
            : "No facilities work needed for " +
              title +
              "? Hide this occurrence for the team? It stays on the calendar and can be restored under Hidden."
        }
      >
        {hidden ? "Restore" : "Hide"}
      </Submit>
    </ActionForm>
  );
}
