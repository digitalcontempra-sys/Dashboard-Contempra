import type { TaskCardDTO } from "../../shared/types";
import { taskTime } from "./time";

/** Marks a Task Card its creator changed after sending it. */
export function EditedTag({ task }: { task: TaskCardDTO }) {
  if (!task.editedAt) return null;
  return (
    <span
      title={`Edited ${taskTime(task.editedAt)}`}
      className="rounded-md bg-black/10 px-1.5 py-px text-[10px] font-bold"
    >
      Edited
    </span>
  );
}
