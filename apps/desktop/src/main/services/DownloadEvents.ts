import type {
  DownloadCancelPayload,
  DownloadCompletePayload,
  DownloadErrorPayload,
  DownloadExistsPayload,
  DownloadInitPayload,
  DownloadPausedPayload,
  DownloadProgressPayload,
  DownloadResumedPayload,
  DownloadStagePayload,
  DownloadStartPayload,
} from "@grabbr/contracts/rpc";
import { Context, Effect, Layer, PubSub, Stream } from "effect";

export type DownloadEvent =
  | ({ readonly _tag: "DownloadInit" } & DownloadInitPayload)
  | ({ readonly _tag: "DownloadStart" } & DownloadStartPayload)
  | ({ readonly _tag: "DownloadProgress" } & DownloadProgressPayload)
  | ({ readonly _tag: "DownloadStage" } & DownloadStagePayload)
  | ({ readonly _tag: "DownloadPaused" } & DownloadPausedPayload)
  | ({ readonly _tag: "DownloadResumed" } & DownloadResumedPayload)
  | ({ readonly _tag: "DownloadComplete" } & DownloadCompletePayload)
  | ({ readonly _tag: "DownloadExists" } & DownloadExistsPayload)
  | ({ readonly _tag: "DownloadError" } & DownloadErrorPayload)
  | ({ readonly _tag: "DownloadCancel" } & DownloadCancelPayload);

export class DownloadEvents extends Context.Service<
  DownloadEvents,
  {
    readonly publish: (event: DownloadEvent) => Effect.Effect<void>;
    readonly subscribe: Stream.Stream<DownloadEvent>;
  }
>()("grabbr/desktop/DownloadEvents") {
  static readonly layer = Layer.effect(
    DownloadEvents,
    Effect.gen(function* () {
      const pubsub = yield* PubSub.bounded<DownloadEvent>({
        capacity: 256,
        replay: 32,
      });

      yield* Effect.addFinalizer(() => PubSub.shutdown(pubsub));

      const publish = Effect.fn("DownloadEvents.publish")(function* (event: DownloadEvent) {
        yield* PubSub.publish(pubsub, event);
      });

      const subscribe = Stream.fromPubSub(pubsub);

      return DownloadEvents.of({
        publish,
        subscribe,
      });
    }),
  );
}
