import type { SetDefaultModelInput, SetDefaultModelOutput } from "../rpc/contract.ts";

export interface ModelSwitchTarget {
  readonly providerID: string;
  readonly modelID: string;
  readonly variant?: string | undefined;
  readonly sessionID?: string | undefined;
  readonly title?: string | undefined;
}

export interface AdaptiveComposerLike {
  readonly setModel?: ((model: {
    readonly providerID: string;
    readonly modelID: string;
    readonly variant?: string;
  }) => boolean) | undefined;
  readonly model?: (() => {
    readonly providerID: string;
    readonly modelID: string;
    readonly variant?: string;
  } | undefined) | undefined;
}

export interface AdaptiveScreenLike {
  readonly composer?: AdaptiveComposerLike | undefined;
}

export interface AdaptiveSessionClientLike {
  readonly create?: ((input?: {
    readonly title?: string;
    readonly model?: {
      readonly id: string;
      readonly providerID: string;
      readonly variant?: string;
    };
  }) => Promise<{ readonly id: string }>) | undefined;
  readonly switchModel?: ((input: {
    readonly sessionID: string;
    readonly model: {
      readonly id: string;
      readonly providerID: string;
      readonly variant?: string;
    };
  }) => Promise<void>) | undefined;
}

export interface ModelSwitchOutcome {
  readonly ok: boolean;
  readonly via: "composer" | "session" | "none";
  readonly detail?: string | undefined;
}

export interface StartChatOutcome {
  readonly ok: boolean;
  readonly sessionID?: string | undefined;
  readonly detail?: string | undefined;
}

/**
 * Adaptive model switch supporting both OpenCode v2.6+ (`screen.composer.setModel` with `modelID`)
 * and v2.5.1 fallback (`client.session.switchModel` with `id`).
 */
export async function switchActiveModel(
  deps: {
    readonly screen?: AdaptiveScreenLike | undefined;
    readonly sessionClient?: AdaptiveSessionClientLike | undefined;
    readonly currentSessionID?: string | undefined;
  },
  target: ModelSwitchTarget,
): Promise<ModelSwitchOutcome> {
  const composer = deps.screen?.composer;
  if (composer !== undefined && typeof composer.setModel === "function") {
    const applied = composer.setModel({
      providerID: target.providerID,
      modelID: target.modelID,
      ...(target.variant !== undefined ? { variant: target.variant } : {}),
    });
    if (applied === true) {
      return { ok: true, via: "composer" };
    }
  }

  const sessionID = target.sessionID ?? deps.currentSessionID;
  const switchModel = deps.sessionClient?.switchModel;
  if (sessionID !== undefined && sessionID.length > 0 && typeof switchModel === "function") {
    await switchModel({
      sessionID,
      model: {
        id: target.modelID,
        providerID: target.providerID,
        ...(target.variant !== undefined ? { variant: target.variant } : {}),
      },
    });
    return { ok: true, via: "session" };
  }

  return {
    ok: false,
    via: "none",
    detail: "No active session or composer available to switch model.",
  };
}

/**
 * Persists the default model for future sessions via ZeroRpc.setDefaultModel.
 */
export async function setDefaultModelForNewChats(
  setDefaultRpc: (input: SetDefaultModelInput) => Promise<SetDefaultModelOutput>,
  target: ModelSwitchTarget,
): Promise<SetDefaultModelOutput> {
  return setDefaultRpc({
    providerID: target.providerID,
    modelID: target.modelID,
    ...(target.variant !== undefined ? { variant: target.variant } : {}),
    ...(target.sessionID !== undefined ? { sessionID: target.sessionID } : {}),
  });
}

/**
 * 1-click Start Chat with Model: creates a session seeded with the chosen model and
 * explicitly calls switchModel so v2.5.1 servers bind the model immediately.
 */
export async function startChatWithModel(
  sessionClient: AdaptiveSessionClientLike | undefined,
  target: ModelSwitchTarget,
): Promise<StartChatOutcome> {
  if (sessionClient === undefined || typeof sessionClient.create !== "function") {
    return {
      ok: false,
      detail: "Session creation API is unavailable in this host.",
    };
  }

  const modelPayload = {
    id: target.modelID,
    providerID: target.providerID,
    ...(target.variant !== undefined ? { variant: target.variant } : {}),
  };

  const created = await sessionClient.create({
    model: modelPayload,
    ...(target.title !== undefined ? { title: target.title } : {}),
  });

  if (typeof sessionClient.switchModel === "function" && created.id.length > 0) {
    await sessionClient.switchModel({
      sessionID: created.id,
      model: modelPayload,
    });
  }

  return {
    ok: true,
    sessionID: created.id,
  };
}

/**
 * Opens an HTTP/HTTPS documentation or signup link via the host system API when available.
 */
export function openExternalDocsUrl(
  system: { readonly openExternal?: ((url: string) => void) | undefined } | undefined,
  url: string,
): boolean {
  if (!/^https?:\/\//i.test(url)) {
    return false;
  }
  if (system !== undefined && typeof system.openExternal === "function") {
    system.openExternal(url);
    return true;
  }
  return false;
}
