import {
  DefaultPreferences,
  type PreferenceKey,
  type PreferenceMap,
  type Preferences,
  withByPath,
} from "@grabbr/shared/preferences";
import { Effect } from "effect";
import { toast } from "svelte-sonner";

import { rpc } from "#lib/rpc";

class PreferencesState {
  data = $state<Preferences>(DefaultPreferences);
  loading = $state(true);
  // Serializes setPreference RPCs so rapid updates cannot complete out of
  // order or roll back over a newer optimistic value.
  private writeChain: Promise<void> = Promise.resolve();

  async load(): Promise<void> {
    await Effect.runPromise(
      Effect.tryPromise({
        try: () => rpc.request.getPreferences(),
        catch: (error) => error,
      }).pipe(
        Effect.tap((saved) =>
          Effect.sync(() => {
            this.data = saved;
          }),
        ),
        Effect.catch(() =>
          Effect.sync(() => {
            toast.error("Failed to load preferences");
          }),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            this.loading = false;
          }),
        ),
      ),
    );
  }

  async reload(): Promise<void> {
    await this.load();
  }

  async update<K extends PreferenceKey>(key: K, value: PreferenceMap[K]): Promise<void> {
    const run = this.writeChain.then(() => this.performUpdate(key, value));
    this.writeChain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async performUpdate<K extends PreferenceKey>(
    key: K,
    value: PreferenceMap[K],
  ): Promise<void> {
    const previous = this.data;
    try {
      this.data = withByPath(this.data, key, value);
    } catch {
      toast.error("Failed to save preference");
      return;
    }

    await Effect.runPromise(
      Effect.tryPromise({
        try: () => rpc.request.setPreference({ key, value }),
        catch: (error) => error,
      }).pipe(
        Effect.catch(() =>
          Effect.sync(() => {
            this.data = previous;
            toast.error("Failed to save preference");
          }),
        ),
      ),
    );
  }
}

export const preferences = new PreferencesState();
