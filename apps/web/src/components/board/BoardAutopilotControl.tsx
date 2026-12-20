import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  BOARD_AUTOPILOT_MAX_RUNNING,
  type BoardAutopilotSettings,
  type EnvironmentId,
  type ProjectId,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { useState } from "react";

import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { Switch } from "~/components/ui/switch";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";

const RUNNING_CHOICES = Array.from(
  { length: BOARD_AUTOPILOT_MAX_RUNNING },
  (_, index) => index + 1,
);

export function BoardAutopilotControl({
  environmentId,
  projectId,
  settings,
  running,
  canEdit,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId;
  readonly settings: BoardAutopilotSettings;
  /** Cards with a thread working on them now. */
  readonly running: number;
  readonly canEdit: boolean;
}) {
  const gt = useGT();
  const setAutopilot = useAtomCommand(serverEnvironment.setBoardAutopilot, {
    label: "board autopilot set",
  });
  const [error, setError] = useState<string | null>(null);

  const save = async (next: BoardAutopilotSettings) => {
    setError(null);
    const result = await setAutopilot({ environmentId, input: { projectId, ...next } });
    if (result._tag !== "Failure" || isAtomCommandInterrupted(result)) return;
    const failure = squashAtomCommandFailure(result);
    setError(failure instanceof Error ? failure.message : gt`Could not change autopilot.`);
  };

  return (
    <div className="flex items-center gap-2">
      {error === null ? null : (
        <span className="max-w-72 truncate text-destructive-foreground text-xs">{error}</span>
      )}
      <div className="flex h-8 items-center gap-1.5 rounded-full border bg-background ps-1.5 pe-0.5 text-xs sm:h-7">
        <Tooltip>
          <TooltipTrigger
            delay={300}
            render={
              <label className="inline-flex cursor-pointer items-center gap-1.5 pe-1 text-foreground">
                <Switch
                  size="sm"
                  checked={settings.enabled}
                  disabled={!canEdit}
                  onCheckedChange={(enabled) => void save({ ...settings, enabled })}
                />
                <T>Autopilot</T>
              </label>
            }
          />
          <TooltipPopup className="max-w-72">
            <T>
              Starts To do cards that have a role once the cards they wait on are done, using the
              project's default model in the project folder. A finished card moves to Review. A card
              that fails twice is handed to a planner to rework.
            </T>
          </TooltipPopup>
        </Tooltip>
        {settings.enabled ? (
          <>
            <span className="text-muted-foreground tabular-nums">
              {gt`${{ count: running }} running`}
            </span>
            <Select
              value={String(settings.maxRunning)}
              disabled={!canEdit}
              onValueChange={(value) => void save({ ...settings, maxRunning: Number(value) })}
            >
              <SelectTrigger
                size="xs"
                variant="ghost"
                className="w-auto"
                aria-label={gt`Cards running at once`}
              >
                <SelectValue>{gt`up to ${{ count: settings.maxRunning }}`}</SelectValue>
              </SelectTrigger>
              <SelectPopup>
                {RUNNING_CHOICES.map((count) => (
                  <SelectItem key={count} value={String(count)}>
                    {gt`${{ count }} at a time`}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </>
        ) : null}
      </div>
    </div>
  );
}
