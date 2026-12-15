"use client";

import { useState } from "react";
import { setLineUnits } from "@/app/actions/invoice-upload";
import { ActionForm, Submit } from "./action-form";
import { UnitPicker, type Unit } from "./unit-picker";

/** Change which units a saved invoice line is for. */
export function LineUnits({ lineId, units, initial }: { lineId: string; units: Unit[]; initial: string[] }) {
  const [value, setValue] = useState(initial);
  const changed = value.length !== initial.length || value.some((id) => !initial.includes(id));
  return (
    <div data-edit-units className="mt-1.5">
      <ActionForm action={setLineUnits.bind(null, lineId)}>
        <input type="hidden" name="assetIds" value={JSON.stringify(value)} />
        <UnitPicker units={units} value={value} onChange={setValue} />
        {changed && (
          <div className="mt-2">
            <Submit variant="secondary">Save units</Submit>
          </div>
        )}
      </ActionForm>
    </div>
  );
}
