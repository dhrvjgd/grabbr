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
  loadFailed = $state(false);
  // Serializes setPreference and reload RPCs so rapid updates cannot complete
  // out of order or roll back over a newer optimistic value.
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
            this.loadFailed = false;
          }),
        ),
        Effect.catch(() =>
          Effect.sync(() => {
            this.loadFailed = true;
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
    const run = this.writeChain.then(() => this.load());
    this.writeChain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  async update<K extends PreferenceKey>(key: K, value: PreferenceMap[K]): Promise<void> {
    return this.updateMany([{ key, value }]);
  }

  async updateMany(
    entries: ReadonlyArray<{
      readonly key: PreferenceKey;
      readonly value: PreferenceMap[PreferenceKey];
    }>,
  ): Promise<void> {
    if (entries.length === 0) return;
    const run = this.writeChain.then(() => this.performUpdateMany(entries));
    this.writeChain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async performUpdateMany(
    entries: ReadonlyArray<{
      readonly key: PreferenceKey;
      readonly value: PreferenceMap[PreferenceKey];
    }>,
  ): Promise<void> {
    const previous = this.data;
    try {
      let next = this.data;
      for (const { key, value } of entries) {
        next = withByPath(next, key, value);
      }
      this.data = next;
    } catch {
      toast.error("Failed to save preference");
      return;
    }

    await Effect.runPromise(
      Effect.forEach(entries, ({ key, value }) =>
        Effect.tryPromise({
          try: () => rpc.request.setPreference({ key, value }),
          catch: (error) => error,
        }),
      ).pipe(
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
