import {
  DefaultPreferences,
  type PreferenceKey,
  type PreferenceMap,
  type Preferences,
  type PreferenceUpdate,
  withByPaths,
} from "@grabbr/shared/preferences";
import { toast } from "svelte-sonner";

import { rpc } from "#lib/rpc";

class PreferencesState {
  data = $state<Preferences>(DefaultPreferences);
  loading = $state(true);
  loadFailed = $state(false);
  private writeChain: Promise<void> = Promise.resolve();

  // Resets, loads and optimistic changes must finish in the order they were requested.
  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.writeChain.then(operation);
    this.writeChain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async read(): Promise<boolean> {
    try {
      this.data = await rpc.request.getPreferences();
      this.loadFailed = false;
      return true;
    } catch {
      this.loadFailed = true;
      toast.error("Failed to load preferences");
      return false;
    } finally {
      this.loading = false;
    }
  }

  whenSaved(): Promise<void> {
    return this.writeChain;
  }

  load(): Promise<boolean> {
    return this.enqueue(() => this.read());
  }

  reset(): Promise<boolean> {
    return this.enqueue(async () => {
      await rpc.request.clearPreferences();
      return this.read();
    });
  }

  update<K extends PreferenceKey>(key: K, value: PreferenceMap[K]): Promise<boolean> {
    return this.updateMany([{ key, value }]);
  }

  updateMany(entries: ReadonlyArray<PreferenceUpdate>): Promise<boolean> {
    if (!entries.length) return Promise.resolve(true);
    return this.enqueue(async () => {
      const previous = this.data;
      try {
        this.data = withByPaths(previous, entries);
        await rpc.request.setPreferences($state.snapshot(entries));
        return true;
      } catch {
        this.data = previous;
        toast.error("Failed to save preference");
        return false;
      }
    });
  }
}

export const preferences = new PreferencesState();
