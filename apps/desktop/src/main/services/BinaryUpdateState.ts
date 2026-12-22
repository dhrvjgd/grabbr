import type { BinaryUpdateState } from "@grabbr/contracts/rpc";
import { Context, Effect, Layer, PubSub, Ref, Stream } from "effect";

export class BinaryUpdateStateService extends Context.Service<
  BinaryUpdateStateService,
  {
    readonly getState: Effect.Effect<BinaryUpdateState>;
    readonly setYtDlp: (state: BinaryUpdateState["ytDlp"]) => Effect.Effect<void>;
    readonly setFfmpeg: (state: BinaryUpdateState["ffmpeg"]) => Effect.Effect<void>;
    readonly subscribe: Stream.Stream<BinaryUpdateState>;
  }
>()("grabbr/desktop/BinaryUpdateStateService") {
  static readonly layer = Layer.effect(
    BinaryUpdateStateService,
    Effect.gen(function* () {
      const stateRef = yield* Ref.make<BinaryUpdateState>({ ytDlp: "idle", ffmpeg: "idle" });
      const pubsub = yield* PubSub.bounded<BinaryUpdateState>({ capacity: 32, replay: 0 });
      yield* Effect.addFinalizer(() => PubSub.shutdown(pubsub));

      const update = (fn: (current: BinaryUpdateState) => BinaryUpdateState) =>
        Effect.gen(function* () {
          const next = yield* Ref.updateAndGet(stateRef, fn);
          yield* PubSub.publish(pubsub, next).pipe(Effect.ignore);
        });

      return BinaryUpdateStateService.of({
        getState: Ref.get(stateRef),
        setYtDlp: (ytDlp) => update((current) => ({ ...current, ytDlp })),
        setFfmpeg: (ffmpeg) => update((current) => ({ ...current, ffmpeg })),
        subscribe: Stream.fromPubSub(pubsub),
      });
    }),
  );
}
