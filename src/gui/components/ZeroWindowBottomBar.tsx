import { Show } from "solid-js";
import type { ZeroState } from "../../shared/types.ts";
import { formatDefaultModel, type GuiUi } from "../types.ts";

export interface ZeroWindowBottomBarProps {
  readonly ui: GuiUi;
  readonly state: ZeroState;
  readonly busy: boolean;
  readonly lastError?: string | undefined;
  readonly onOpenDialog: () => void;
  readonly onTogglePolicy: () => void;
  readonly onOpenSettings: () => void;
  readonly onSyncRegistry: () => void;
}

/**
 * Compact monochrome status and quick-action bar rendered in `window.bottom`
 * when no active session is mounted (e.g., Home `/` or New Session `/new-session`).
 */
export function ZeroWindowBottomBar(props: ZeroWindowBottomBarProps) {
  return (
    <div
      data-testid="zero-window-bottom-bar"
      style={{
        display: "flex",
        "align-items": "center",
        "justify-content": "space-between",
        gap: "8px",
        "flex-wrap": "wrap",
        padding: "4px 10px",
        "border-top": "1px solid currentColor",
        "font-size": "12px",
      }}
    >
      <div
        data-testid="zero-window-bottom-status"
        style={{
          display: "flex",
          "align-items": "center",
          gap: "8px",
          "flex-wrap": "wrap",
        }}
      >
        <span
          data-testid="zero-window-bottom-pill"
          style={{
            border: "1px solid currentColor",
            "border-radius": "999px",
            padding: "1px 8px",
            "font-weight": "600",
          }}
        >
          {props.state.policy.enabled ? "$0 Active" : "Zero Off"} · {props.state.visibleModels}/
          {props.state.totalModels}
        </span>
        <span>Default: {formatDefaultModel(props.state)}</span>
        <Show when={props.state.activeCooldowns.length > 0}>
          <span>{props.state.activeCooldowns.length} cooldown</span>
        </Show>
        <Show when={props.lastError}>
          {(message) => <span role="alert">{message()}</span>}
        </Show>
      </div>

      <div
        style={{
          display: "flex",
          "align-items": "center",
          gap: "6px",
          "flex-wrap": "wrap",
        }}
      >
        <props.ui.Button
          size="small"
          variant="contrast"
          onClick={() => props.onOpenDialog()}
        >
          Open Zero Picker (/zero)
        </props.ui.Button>
        <props.ui.Button
          size="small"
          variant="neutral"
          disabled={props.busy}
          onClick={() => props.onTogglePolicy()}
        >
          {props.state.policy.enabled ? "Disable $0 Filter" : "Enable $0 Filter"}
        </props.ui.Button>
        <props.ui.Button
          size="small"
          variant="neutral"
          onClick={() => props.onOpenSettings()}
        >
          Settings
        </props.ui.Button>
        <props.ui.Button
          size="small"
          variant="neutral"
          busy={props.busy}
          onClick={() => props.onSyncRegistry()}
        >
          Sync Registry
        </props.ui.Button>
      </div>
    </div>
  );
}
